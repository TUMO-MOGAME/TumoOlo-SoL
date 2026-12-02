//! Our program creates, seeds and resolves real pm-AMM markets by CPI with a PDA authority, by rule only.
//! Runs in LiteSVM against the pm-AMM and Metaplex programs dumped from devnet
//! (`scripts/dump-fixtures.sh`), the pattern from gabchess/worldcup-pari-market (MIT).

use {
    anchor_lang::{
        prelude::Pubkey, solana_program::instruction::Instruction, AccountDeserialize,
        InstructionData, ToAccountMetas,
    },
    anchor_spl::associated_token::get_associated_token_address,
    base64::Engine,
    litesvm::LiteSVM,
    nearcast_resolver::{
        constants::*,
        instructions::CreateMarketArgs,
        pm_amm,
        state::{market_id, Comparison, Metric, RuleStatus},
        MarketRule,
    },
    solana_account::Account,
    solana_clock::Clock,
    solana_keypair::Keypair,
    solana_message::{Message, VersionedMessage},
    solana_signer::Signer,
    solana_transaction::versioned::VersionedTransaction,
    std::path::Path,
};

const TOKEN_PROGRAM: Pubkey = anchor_spl::token::ID;
const ATA_PROGRAM: Pubkey = anchor_spl::associated_token::ID;
const SYSTEM_PROGRAM: Pubkey = anchor_lang::system_program::ID;
const RENT_SYSVAR: Pubkey = anchor_lang::prelude::rent::ID;
const NOW: i64 = 1_800_000_000;
const USDC: u64 = 1_000_000;

fn fixtures() -> std::path::PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures")
}

struct Env {
    svm: LiteSVM,
    creator: Keypair,
    authority: Pubkey,
}

fn token_account_data(mint: &Pubkey, owner: &Pubkey, amount: u64) -> Vec<u8> {
    let mut d = vec![0u8; 165];
    d[0..32].copy_from_slice(mint.as_ref());
    d[32..64].copy_from_slice(owner.as_ref());
    d[64..72].copy_from_slice(&amount.to_le_bytes());
    d[108] = 1; // AccountState::Initialized
    d
}

fn load_mint_at(svm: &mut LiteSVM, address: Pubkey) {
    let json: serde_json::Value =
        serde_json::from_slice(&std::fs::read(fixtures().join("musdc_mint.json")).unwrap()).unwrap();
    let data = base64::engine::general_purpose::STANDARD
        .decode(json["account"]["data"][0].as_str().unwrap())
        .unwrap();
    svm.set_account(
        address,
        Account { lamports: 1_461_600, data, owner: TOKEN_PROGRAM, executable: false, rent_epoch: 0 },
    )
    .unwrap();
}

fn give_usdc(svm: &mut LiteSVM, mint: &Pubkey, owner: &Pubkey, amount: u64) -> Pubkey {
    let ata = get_associated_token_address(owner, mint);
    svm.set_account(
        ata,
        Account {
            lamports: 2_039_280,
            data: token_account_data(mint, owner, amount),
            owner: TOKEN_PROGRAM,
            executable: false,
            rent_epoch: 0,
        },
    )
    .unwrap();
    ata
}

fn set_time(svm: &mut LiteSVM, ts: i64) {
    let mut c: Clock = svm.get_sysvar();
    c.unix_timestamp = ts;
    svm.set_sysvar(&c);
}

fn setup() -> Env {
    let mut svm = LiteSVM::new();
    svm.add_program(
        nearcast_resolver::id(),
        include_bytes!(concat!(env!("CARGO_TARGET_TMPDIR"), "/../deploy/nearcast_resolver.so")),
    )
    .unwrap();
    svm.add_program(pm_amm::ID, &std::fs::read(fixtures().join("pm_amm.so")).unwrap()).unwrap();
    svm.add_program(METAPLEX_PROGRAM_ID, &std::fs::read(fixtures().join("mpl_token_metadata.so")).unwrap())
        .unwrap();
    load_mint_at(&mut svm, MUSDC_MINT);
    set_time(&mut svm, NOW);

    let creator = Keypair::new();
    svm.airdrop(&creator.pubkey(), 10_000_000_000).unwrap();
    give_usdc(&mut svm, &MUSDC_MINT, &creator.pubkey(), 1_000 * USDC);

    // The authority PDA holds no data and is funded with plain SOL.
    let (authority, _) = Pubkey::find_program_address(&[AUTHORITY_SEED], &nearcast_resolver::id());
    svm.airdrop(&authority, 1_000_000_000).unwrap();

    // The creator is the config admin: only the admin may create markets (SR-01).
    let ix = Instruction::new_with_bytes(
        nearcast_resolver::id(),
        &nearcast_resolver::instruction::InitConfig { attester: Keypair::new().pubkey() }.data(),
        nearcast_resolver::accounts::InitConfig {
            admin: creator.pubkey(),
            config: config_pda(),
            system_program: SYSTEM_PROGRAM,
        }
        .to_account_metas(None),
    );
    send(&mut svm, ix, &[&creator]).expect("init_config");
    Env { svm, creator, authority }
}

fn cu_limit() -> Instruction {
    let mut data = vec![2u8];
    data.extend_from_slice(&1_400_000u32.to_le_bytes());
    Instruction::new_with_bytes(
        anchor_lang::prelude::pubkey!("ComputeBudget111111111111111111111111111111"),
        &data,
        vec![],
    )
}

/// Sends `[cu_limit, ix]`. Returns Ok(logs) or Err(debug string including the logs).
fn send(svm: &mut LiteSVM, ix: Instruction, signers: &[&Keypair]) -> Result<Vec<String>, String> {
    svm.expire_blockhash();
    let payer = signers[0].pubkey();
    let msg = Message::new_with_blockhash(&[cu_limit(), ix], Some(&payer), &svm.latest_blockhash());
    let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), signers).unwrap();
    match svm.send_transaction(tx) {
        Ok(meta) => Ok(meta.logs),
        Err(e) => Err(format!("{:?}\n{}", e.err, e.meta.logs.join("\n"))),
    }
}

const END: i64 = NOW + 600;
const SETTLE_AFTER: i64 = END + 6 * 3600;
const FEED: [u8; 32] = [7u8; 32];

fn args(city: &str, end_ts: i64) -> CreateMarketArgs {
    CreateMarketArgs {
        city: city.to_string(),
        lat_e2: -129,
        lon_e2: 3682,
        metric: Metric::RainMm,
        comparison: Comparison::AtLeast,
        threshold_e6: 1_000_000,
        date: 20261204,
        end_ts,
        settle_after: end_ts + 6 * 3600,
        feed_hash: FEED,
        fallback_yes: false,
        name: format!("Rain in {city} on Fri 4 Dec?"),
        initial_price_bps: 5000,
        seed_amount: 50 * USDC,
    }
}

fn id_of(a: &CreateMarketArgs) -> u64 {
    market_id(&a.city, a.metric, a.comparison, a.threshold_e6, a.date)
}

fn pm_market_for(id: u64) -> Pubkey {
    Pubkey::find_program_address(&[PM_MARKET_SEED, &id.to_le_bytes()], &pm_amm::ID).0
}

fn metadata(mint: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(
        &[b"metadata", METAPLEX_PROGRAM_ID.as_ref(), mint.as_ref()],
        &METAPLEX_PROGRAM_ID,
    )
    .0
}

fn config_pda() -> Pubkey {
    Pubkey::find_program_address(&[CONFIG_SEED], &nearcast_resolver::id()).0
}

fn create_ix(env: &Env, a: CreateMarketArgs, pm_market: Pubkey, mint: Pubkey) -> Instruction {
    create_ix_as(env, env.creator.pubkey(), a, pm_market, mint)
}

fn create_ix_as(env: &Env, creator: Pubkey, a: CreateMarketArgs, pm_market: Pubkey, mint: Pubkey) -> Instruction {
    let yes = Pubkey::find_program_address(&[b"yes_mint", pm_market.as_ref()], &pm_amm::ID).0;
    let no = Pubkey::find_program_address(&[b"no_mint", pm_market.as_ref()], &pm_amm::ID).0;
    Instruction::new_with_bytes(
        nearcast_resolver::id(),
        &nearcast_resolver::instruction::CreateMarket { args: a }.data(),
        nearcast_resolver::accounts::CreateMarket {
            creator,
            config: config_pda(),
            authority: env.authority,
            rule: Pubkey::find_program_address(&[RULE_SEED, pm_market.as_ref()], &nearcast_resolver::id()).0,
            pm_market,
            collateral_mint: mint,
            yes_mint: yes,
            no_mint: no,
            vault: Pubkey::find_program_address(&[b"vault", pm_market.as_ref()], &pm_amm::ID).0,
            yes_metadata: metadata(&yes),
            no_metadata: metadata(&no),
            creator_collateral: get_associated_token_address(&creator, &mint),
            lp_position: Pubkey::find_program_address(
                &[b"lp", pm_market.as_ref(), creator.as_ref()],
                &pm_amm::ID,
            )
            .0,
            authority_collateral: get_associated_token_address(&env.authority, &mint),
            token_metadata_program: METAPLEX_PROGRAM_ID,
            pm_amm_program: pm_amm::ID,
            system_program: SYSTEM_PROGRAM,
            token_program: TOKEN_PROGRAM,
            associated_token_program: ATA_PROGRAM,
            rent: RENT_SYSVAR,
        }
        .to_account_metas(None),
    )
}

fn fallback_ix(authority: Pubkey, caller: Pubkey, pm_market: Pubkey) -> Instruction {
    Instruction::new_with_bytes(
        nearcast_resolver::id(),
        &nearcast_resolver::instruction::ResolveFallback {}.data(),
        nearcast_resolver::accounts::ResolveFallback {
            caller,
            authority,
            rule: rule_pda(&pm_market),
            pm_market,
            pm_amm_program: pm_amm::ID,
        }
        .to_account_metas(None),
    )
}

fn rule_pda(pm_market: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[RULE_SEED, pm_market.as_ref()], &nearcast_resolver::id()).0
}

fn read_rule(svm: &LiteSVM, pm_market: &Pubkey) -> MarketRule {
    MarketRule::try_deserialize(&mut svm.get_account(&rule_pda(pm_market)).unwrap().data.as_slice()).unwrap()
}

fn read_market(svm: &LiteSVM, pm_market: &Pubkey) -> pm_amm::accounts::Market {
    let acc = svm.get_account(pm_market).expect("pm-AMM market exists");
    assert_eq!(acc.owner, pm_amm::ID);
    pm_amm::accounts::Market::try_deserialize(&mut acc.data.as_slice()).unwrap()
}

fn try_create(env: &mut Env, a: CreateMarketArgs) -> Result<(Pubkey, Vec<String>), String> {
    let pm_market = pm_market_for(id_of(&a));
    let ix = create_ix(env, a, pm_market, MUSDC_MINT);
    let c = env.creator.insecure_clone();
    send(&mut env.svm, ix, &[&c]).map(|logs| (pm_market, logs))
}

fn create_default(env: &mut Env, city: &str) -> Pubkey {
    try_create(env, args(city, END)).expect("create_market").0
}

fn stranger(env: &mut Env) -> Keypair {
    let k = Keypair::new();
    env.svm.airdrop(&k.pubkey(), 1_000_000_000).unwrap();
    k
}

// ---------- create: authority, seed, rule ----------

#[test]
fn creates_and_seeds_with_pda_authority_and_stores_the_rule() {
    let mut env = setup();
    let a = args("Nairobi", END);
    let id = id_of(&a);
    let (pm_market, logs) = try_create(&mut env, a).unwrap();

    // Authority check: the pm-AMM market's authority is our PDA, not a person.
    let m = read_market(&env.svm, &pm_market);
    assert_eq!(m.authority, env.authority);
    assert_eq!(m.market_id, id);
    assert_eq!(m.collateral_mint, MUSDC_MINT);
    assert!(!m.resolved);

    // Seeded in the same instruction: the vault holds the seed.
    let vault = env.svm.get_account(&m.vault).unwrap();
    assert_eq!(u64::from_le_bytes(vault.data[64..72].try_into().unwrap()), 50 * USDC);

    // The rule is stored exactly as asked.
    let r = read_rule(&env.svm, &pm_market);
    assert_eq!(r.market_id, id);
    assert_eq!(r.city, "Nairobi");
    assert_eq!((r.lat_e2, r.lon_e2), (-129, 3682));
    assert_eq!(r.metric, Metric::RainMm);
    assert_eq!(r.comparison, Comparison::AtLeast);
    assert_eq!(r.threshold_e6, 1_000_000);
    assert_eq!(r.end_ts, END);
    assert_eq!(r.settle_after, SETTLE_AFTER);
    assert_eq!(r.feed_hash, FEED);
    assert!(!r.fallback_yes);
    assert_eq!(r.status, RuleStatus::Open);

    // The PDA paid rent for the pm-AMM accounts and is still a data-less system account.
    let auth = env.svm.get_account(&env.authority).unwrap();
    assert!(auth.data.is_empty());
    assert_eq!(auth.owner, SYSTEM_PROGRAM);
    assert!(auth.lamports < 1_000_000_000);

    // The creator-fee account exists for the PDA (pm-AMM swaps need it).
    assert!(env.svm.get_account(&get_associated_token_address(&env.authority, &MUSDC_MINT)).is_some());

    // MarketCreated event emitted (indexed by /stats).
    assert!(logs.iter().any(|l| l.starts_with("Program data:")), "{logs:?}");
}

// ---------- fallback: timing, side, permissionless, once ----------

#[test]
fn fallback_is_too_early_until_settle_after_plus_delay() {
    let mut env = setup();
    let pm_market = create_default(&mut env, "Lagos");
    let s = stranger(&mut env);
    for t in [END, SETTLE_AFTER, SETTLE_AFTER + FALLBACK_DELAY_SECS - 1] {
        set_time(&mut env.svm, t);
        let err = send(&mut env.svm, fallback_ix(env.authority, s.pubkey(), pm_market), &[&s]).unwrap_err();
        assert!(err.contains("TooEarly"), "t={t}: {err}");
    }
}

#[test]
fn anyone_can_trigger_fallback_and_it_resolves_to_the_declared_side() {
    let mut env = setup();
    let mut a_no = args("Lima", END);
    a_no.fallback_yes = false;
    let mut a_yes = args("Lima", END);
    a_yes.threshold_e6 = 2_000_000; // a different question
    a_yes.fallback_yes = true;
    let (m_no, _) = try_create(&mut env, a_no).unwrap();
    let (m_yes, _) = try_create(&mut env, a_yes).unwrap();

    set_time(&mut env.svm, SETTLE_AFTER + FALLBACK_DELAY_SECS);
    let s = stranger(&mut env); // not the creator: fallback is permissionless
    let logs = send(&mut env.svm, fallback_ix(env.authority, s.pubkey(), m_no), &[&s]).expect("fallback no");
    send(&mut env.svm, fallback_ix(env.authority, s.pubkey(), m_yes), &[&s]).expect("fallback yes");

    let (r_no, r_yes) = (read_rule(&env.svm, &m_no), read_rule(&env.svm, &m_yes));
    assert_eq!(r_no.status, RuleStatus::FallbackResolved);
    assert_eq!(r_yes.status, RuleStatus::FallbackResolved);
    assert!(!r_no.yes_won);
    assert!(r_yes.yes_won);

    // pm-AMM agrees: both resolved, with different winning sides.
    let (p_no, p_yes) = (read_market(&env.svm, &m_no), read_market(&env.svm, &m_yes));
    assert!(p_no.resolved && p_yes.resolved);
    assert_ne!(p_no.winning_side, p_yes.winning_side);
    assert!(logs.iter().any(|l| l.starts_with("Program data:")), "MarketResolved event: {logs:?}");
}

#[test]
fn fallback_only_once() {
    let mut env = setup();
    let pm_market = create_default(&mut env, "Accra");
    set_time(&mut env.svm, SETTLE_AFTER + FALLBACK_DELAY_SECS);
    let s = stranger(&mut env);
    send(&mut env.svm, fallback_ix(env.authority, s.pubkey(), pm_market), &[&s]).unwrap();
    let err = send(&mut env.svm, fallback_ix(env.authority, s.pubkey(), pm_market), &[&s]).unwrap_err();
    assert!(err.contains("AlreadyResolved"), "{err}");
}

#[test]
fn fallback_rejects_a_rule_for_another_market() {
    let mut env = setup();
    let m1 = create_default(&mut env, "Seoul");
    let m2 = create_default(&mut env, "Tokyo");
    set_time(&mut env.svm, SETTLE_AFTER + FALLBACK_DELAY_SECS);
    let s = stranger(&mut env);
    let mut ix = fallback_ix(env.authority, s.pubkey(), m1);
    ix.accounts[2].pubkey = rule_pda(&m2); // m2's rule with m1's market
    assert!(send(&mut env.svm, ix, &[&s]).is_err());
    assert_eq!(read_rule(&env.svm, &m1).status, RuleStatus::Open);
}

// ---------- authority ----------

#[test]
fn nobody_can_resolve_directly_on_pm_amm() {
    // Only our PDA is the authority, so a direct pm-AMM resolve_market by any person fails.
    let mut env = setup();
    let pm_market = create_default(&mut env, "Berlin");
    set_time(&mut env.svm, END + 100);
    let c = env.creator.insecure_clone();
    let ix = Instruction::new_with_bytes(
        pm_amm::ID,
        &pm_amm::client::args::ResolveMarket { winning_side: pm_amm::types::Side::Yes }.data(),
        pm_amm::client::accounts::ResolveMarket { signer: c.pubkey(), market: pm_market }.to_account_metas(None),
    );
    let err = send(&mut env.svm, ix, &[&c]).unwrap_err();
    assert!(err.contains("Unauthorized"), "{err}");
}

// ---------- ids and squatting ----------

#[test]
fn market_account_must_match_hashed_id() {
    let mut env = setup();
    let a = args("Cairo", END);
    let wrong = pm_market_for(market_id("Cairo", Metric::RainMm, Comparison::AtLeast, 2_000_000, 20261204));
    let ix = create_ix(&env, a, wrong, MUSDC_MINT);
    let c = env.creator.insecure_clone();
    let err = send(&mut env.svm, ix, &[&c]).unwrap_err();
    assert!(err.contains("MarketIdMismatch"), "{err}");
}

#[test]
fn same_question_cannot_be_created_twice() {
    let mut env = setup();
    create_default(&mut env, "Dhaka");
    assert!(try_create(&mut env, args("Dhaka", END)).is_err());
}

#[test]
fn squatted_id_is_never_adopted() {
    // An attacker creates a pm-AMM market at our hashed id first, with themselves as authority.
    let mut env = setup();
    let a = args("Manila", END);
    let id = id_of(&a);
    let pm_market = pm_market_for(id);
    let attacker = Keypair::new();
    env.svm.airdrop(&attacker.pubkey(), 5_000_000_000).unwrap();
    let yes = Pubkey::find_program_address(&[b"yes_mint", pm_market.as_ref()], &pm_amm::ID).0;
    let no = Pubkey::find_program_address(&[b"no_mint", pm_market.as_ref()], &pm_amm::ID).0;
    let squat = Instruction::new_with_bytes(
        pm_amm::ID,
        &pm_amm::client::args::InitializeMarket { market_id: id, end_ts: END, name: "squat".into(), initial_price_bps: 5000 }
            .data(),
        pm_amm::client::accounts::InitializeMarket {
            authority: attacker.pubkey(),
            market: pm_market,
            collateral_mint: MUSDC_MINT,
            yes_mint: yes,
            no_mint: no,
            vault: Pubkey::find_program_address(&[b"vault", pm_market.as_ref()], &pm_amm::ID).0,
            yes_metadata: metadata(&yes),
            no_metadata: metadata(&no),
            token_metadata_program: METAPLEX_PROGRAM_ID,
            system_program: SYSTEM_PROGRAM,
            token_program: TOKEN_PROGRAM,
            rent: RENT_SYSVAR,
        }
        .to_account_metas(None),
    );
    send(&mut env.svm, squat, &[&attacker]).expect("attacker squats the id");

    // Our create fails (the id is taken), and no Nearcast rule ever points at the squatted market.
    assert!(try_create(&mut env, a).is_err());
    assert!(env.svm.get_account(&rule_pda(&pm_market)).map_or(true, |a| a.data.is_empty()));
    assert_eq!(read_market(&env.svm, &pm_market).authority, attacker.pubkey());
}

// ---------- collateral and inputs ----------

#[test]
fn rejects_any_mint_but_devnet_musdc() {
    let mut env = setup();
    // The mainnet USDC address, built from parts so the full string never appears in the repo.
    let mainnet: Pubkey = ["EPjFWdd5", "AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"].concat().parse().unwrap();
    load_mint_at(&mut env.svm, mainnet);
    give_usdc(&mut env.svm, &mainnet, &env.creator.pubkey(), 1_000 * USDC);
    let a = args("Mumbai", END);
    let pm_market = pm_market_for(id_of(&a));
    let ix = create_ix(&env, a, pm_market, mainnet);
    let c = env.creator.insecure_clone();
    let err = send(&mut env.svm, ix, &[&c]).unwrap_err();
    assert!(err.contains("WrongCollateral"), "{err}");
}

fn expect_create_error(mutate: impl FnOnce(&mut CreateMarketArgs), code: &str) {
    let mut env = setup();
    let mut a = args("Jakarta", END);
    mutate(&mut a);
    let err = try_create(&mut env, a).unwrap_err();
    assert!(err.contains(code), "expected {code}: {err}");
}

#[test]
fn rejects_tiny_seed() {
    expect_create_error(|a| a.seed_amount = 9 * USDC, "SeedTooSmall");
}

#[test]
fn rejects_bad_city() {
    expect_create_error(|a| a.city = "x".repeat(MAX_CITY_LEN + 1), "InvalidCity");
    expect_create_error(|a| a.city = String::new(), "InvalidCity");
}

#[test]
fn rejects_out_of_range_coordinates() {
    expect_create_error(|a| a.lat_e2 = 9001, "InvalidCoordinates");
    expect_create_error(|a| a.lon_e2 = -18001, "InvalidCoordinates");
}

#[test]
fn rejects_settle_after_before_trading_ends() {
    expect_create_error(|a| a.settle_after = a.end_ts - 1, "InvalidSettleWindow");
}

#[test]
fn rejects_settle_after_too_far_out() {
    expect_create_error(|a| a.settle_after = a.end_ts + MAX_SETTLE_GAP_SECS + 1, "InvalidSettleWindow");
}

// ---------- admin-only create (SR-01, SR-02) ----------

/// A wallet with SOL and 1,000 mUSDC that is not the config admin.
fn outsider(env: &mut Env) -> Keypair {
    let k = Keypair::new();
    env.svm.airdrop(&k.pubkey(), 10_000_000_000).unwrap();
    give_usdc(&mut env.svm, &MUSDC_MINT, &k.pubkey(), 1_000 * USDC);
    k
}

#[test]
fn non_admin_cannot_create_a_market() {
    let mut env = setup();
    let o = outsider(&mut env);
    let a = args("Nairobi", END);
    let pm_market = pm_market_for(id_of(&a));
    let pda_before = env.svm.get_balance(&env.authority).unwrap();
    let ix = create_ix_as(&env, o.pubkey(), a, pm_market, MUSDC_MINT);
    let err = send(&mut env.svm, ix, &[&o]).unwrap_err();
    assert!(err.contains("NotAdmin"), "{err}");
    // Nothing was created and the authority PDA paid nothing.
    assert!(env.svm.get_account(&pm_market).map_or(true, |a| a.data.is_empty()));
    assert!(env.svm.get_account(&rule_pda(&pm_market)).map_or(true, |a| a.data.is_empty()));
    assert_eq!(env.svm.get_balance(&env.authority).unwrap(), pda_before);
}

#[test]
fn admin_create_works_and_records_the_admin_as_creator() {
    let mut env = setup();
    let pm_market = create_default(&mut env, "Nairobi");
    assert_eq!(read_rule(&env.svm, &pm_market).creator, env.creator.pubkey());
}

#[test]
fn create_rejects_a_spoofed_config_account() {
    // An attacker can't pass their own "config" (wrong address / seeds) to become admin.
    let mut env = setup();
    let o = outsider(&mut env);
    let a = args("Nairobi", END);
    let pm_market = pm_market_for(id_of(&a));
    let mut ix = create_ix_as(&env, o.pubkey(), a, pm_market, MUSDC_MINT);
    ix.accounts[1].pubkey = Keypair::new().pubkey();
    assert!(send(&mut env.svm, ix, &[&o]).is_err());
}

#[test]
fn squatting_a_question_through_our_program_is_impossible() {
    // SR-01: before the fix, anyone could create the keeper's exact question through create_market with their own
    // feed, timing and fallback side. Now the front-run fails, and the admin's honest create still succeeds.
    let mut env = setup();
    let o = outsider(&mut env);
    let mut evil = args("Manila", END);
    evil.feed_hash = [0xEE; 32];
    evil.fallback_yes = true;
    let pm_market = pm_market_for(id_of(&evil));
    let ix = create_ix_as(&env, o.pubkey(), evil, pm_market, MUSDC_MINT);
    let err = send(&mut env.svm, ix, &[&o]).unwrap_err();
    assert!(err.contains("NotAdmin"), "{err}");
    let (pm, _) = try_create(&mut env, args("Manila", END)).expect("admin creates the honest question");
    assert_eq!(pm, pm_market);
    let r = read_rule(&env.svm, &pm);
    assert_eq!((r.feed_hash, r.fallback_yes, r.creator), (FEED, false, env.creator.pubkey()));
}

// ---------- timing bounds (SR-01b, SR-09) ----------

/// 2027-01-15: the day of the tests' clock (NOW = 1.8e9 = 08:00 UTC). Its earliest local end is 10:00 UTC (UTC+14).
const TODAY: u32 = 20270115;
const TODAY_START: i64 = 1_799_971_200;

#[test]
fn rejects_settle_after_before_the_measured_day_can_have_ended() {
    let earliest = TODAY_START + EARLIEST_LOCAL_DAY_END_SECS;
    assert_eq!(earliest, NOW + 2 * 3600, "date 10:00 UTC");
    expect_create_error(
        |a| {
            a.date = TODAY;
            a.settle_after = earliest - 1;
        },
        "InvalidSettleWindow",
    );
    // Exactly at the bound is accepted.
    let mut env = setup();
    let mut a = args("Jakarta", END);
    a.date = TODAY;
    a.settle_after = earliest;
    try_create(&mut env, a).expect("settle_after at the earliest possible local day end");
}

#[test]
fn rejects_invalid_dates() {
    for bad in [20270229, 20271301, 20270100, 2027011, 19991231] {
        expect_create_error(|a| a.date = bad, "InvalidDate");
    }
}

#[test]
fn rejects_end_ts_more_than_30_days_out() {
    expect_create_error(
        |a| {
            a.end_ts = NOW + MAX_END_AHEAD_SECS + 1;
            a.settle_after = a.end_ts + 3600;
        },
        "EndTooFar",
    );
    let mut env = setup();
    let mut a = args("Jakarta", NOW + MAX_END_AHEAD_SECS);
    a.settle_after = a.end_ts + 3600;
    try_create(&mut env, a).expect("exactly 30 days out is allowed");
}

// ---------- repo guard ----------

/// Fails the build if the mainnet USDC mint appears anywhere in our source.
#[test]
fn mainnet_usdc_mint_never_appears_in_repo() {
    let needle = ["EPjFWdd5", "AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"].concat();
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let mut hits = vec![];
    fn walk(dir: &Path, needle: &str, hits: &mut Vec<String>) {
        let Ok(rd) = std::fs::read_dir(dir) else { return };
        for e in rd.flatten() {
            let p = e.path();
            let name = e.file_name().to_string_lossy().to_string();
            if p.is_dir() {
                if !matches!(name.as_str(), "node_modules" | "target" | ".git" | ".next" | "test-ledger" | ".anchor") {
                    walk(&p, needle, hits);
                }
            } else if let Ok(s) = std::fs::read_to_string(&p) {
                if s.contains(needle) {
                    hits.push(p.display().to_string());
                }
            }
        }
    }
    walk(&root, &needle, &mut hits);
    assert!(hits.is_empty(), "mainnet USDC mint found in: {hits:?}");
}
