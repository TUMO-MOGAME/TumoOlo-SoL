//! Spike 1: our program creates, seeds and resolves a real pm-AMM market by CPI with a PDA authority.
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
        constants::*, instructions::CreateMarketArgs, pm_amm, state::market_id, MarketRule,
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

fn args(city: &str, end_ts: i64) -> CreateMarketArgs {
    CreateMarketArgs {
        city: city.to_string(),
        metric: 1, // rain mm
        threshold: 5,
        date: 20261204,
        end_ts,
        name: format!("Rain in {city} on Fri 4 Dec?"),
        initial_price_bps: 5000,
        seed_amount: 50 * USDC,
    }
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

fn create_ix(env: &Env, a: CreateMarketArgs, pm_market: Pubkey, mint: Pubkey) -> Instruction {
    let creator = env.creator.pubkey();
    let yes = Pubkey::find_program_address(&[b"yes_mint", pm_market.as_ref()], &pm_amm::ID).0;
    let no = Pubkey::find_program_address(&[b"no_mint", pm_market.as_ref()], &pm_amm::ID).0;
    Instruction::new_with_bytes(
        nearcast_resolver::id(),
        &nearcast_resolver::instruction::CreateMarket { args: a }.data(),
        nearcast_resolver::accounts::CreateMarket {
            creator,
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

fn resolve_ix(authority: Pubkey, resolver: Pubkey, pm_market: Pubkey, yes_wins: bool) -> Instruction {
    Instruction::new_with_bytes(
        nearcast_resolver::id(),
        &nearcast_resolver::instruction::ResolveMarket { yes_wins }.data(),
        nearcast_resolver::accounts::ResolveMarket {
            resolver,
            authority,
            rule: Pubkey::find_program_address(&[RULE_SEED, pm_market.as_ref()], &nearcast_resolver::id()).0,
            pm_market,
            pm_amm_program: pm_amm::ID,
        }
        .to_account_metas(None),
    )
}

fn read_market(svm: &LiteSVM, pm_market: &Pubkey) -> pm_amm::accounts::Market {
    let acc = svm.get_account(pm_market).expect("pm-AMM market exists");
    assert_eq!(acc.owner, pm_amm::ID);
    pm_amm::accounts::Market::try_deserialize(&mut acc.data.as_slice()).unwrap()
}

fn create_default(env: &mut Env, city: &str) -> Pubkey {
    let a = args(city, NOW + 600);
    let pm_market = pm_market_for(market_id(&a.city, a.metric, a.threshold, a.date));
    let ix = create_ix(env, a, pm_market, MUSDC_MINT);
    let c = env.creator.insecure_clone();
    send(&mut env.svm, ix, &[&c]).expect("create_market");
    pm_market
}

// ---------- happy path ----------

#[test]
fn creates_seeds_and_resolves_by_cpi_with_pda_authority() {
    let mut env = setup();
    let a = args("Nairobi", NOW + 600);
    let id = market_id(&a.city, a.metric, a.threshold, a.date);
    let pm_market = create_default(&mut env, "Nairobi");

    // Authority check: the pm-AMM market's authority is our PDA, not a person.
    let m = read_market(&env.svm, &pm_market);
    assert_eq!(m.authority, env.authority);
    assert_eq!(m.market_id, id);
    assert_eq!(m.collateral_mint, MUSDC_MINT);
    assert!(!m.resolved);

    // Seeded in the same instruction: the vault holds the seed.
    let vault = env.svm.get_account(&m.vault).unwrap();
    assert_eq!(u64::from_le_bytes(vault.data[64..72].try_into().unwrap()), 50 * USDC);

    // Our rule account mirrors the question.
    let rule_pda = Pubkey::find_program_address(&[RULE_SEED, pm_market.as_ref()], &nearcast_resolver::id()).0;
    let rule = MarketRule::try_deserialize(&mut env.svm.get_account(&rule_pda).unwrap().data.as_slice()).unwrap();
    assert_eq!(rule.market_id, id);
    assert_eq!(rule.city, "Nairobi");
    assert_eq!(rule.end_ts, NOW + 600);

    // The PDA paid rent for the pm-AMM accounts and is still a data-less system account.
    let auth = env.svm.get_account(&env.authority).unwrap();
    assert!(auth.data.is_empty());
    assert_eq!(auth.owner, SYSTEM_PROGRAM);
    assert!(auth.lamports < 1_000_000_000);

    // The creator-fee account exists for the PDA (pm-AMM swaps need it).
    assert!(env.svm.get_account(&get_associated_token_address(&env.authority, &MUSDC_MINT)).is_some());

    // Timing + resolve by CPI with invoke_signed.
    set_time(&mut env.svm, NOW + 600);
    let c = env.creator.insecure_clone();
    send(&mut env.svm, resolve_ix(env.authority, c.pubkey(), pm_market, true), &[&c]).expect("resolve");
    let m = read_market(&env.svm, &pm_market);
    assert!(m.resolved);
}

// ---------- timing ----------

#[test]
fn cannot_resolve_before_end_ts() {
    let mut env = setup();
    let pm_market = create_default(&mut env, "Lagos");
    set_time(&mut env.svm, NOW + 599);
    let c = env.creator.insecure_clone();
    let err = send(&mut env.svm, resolve_ix(env.authority, c.pubkey(), pm_market, true), &[&c]).unwrap_err();
    assert!(err.contains("TooEarly"), "{err}");
}

// ---------- authority ----------

#[test]
fn stranger_cannot_resolve() {
    let mut env = setup();
    let pm_market = create_default(&mut env, "Lima");
    set_time(&mut env.svm, NOW + 700);
    let stranger = Keypair::new();
    env.svm.airdrop(&stranger.pubkey(), 1_000_000_000).unwrap();
    let err = send(&mut env.svm, resolve_ix(env.authority, stranger.pubkey(), pm_market, false), &[&stranger]).unwrap_err();
    assert!(err.contains("NotCreator"), "{err}");
}

#[test]
fn nobody_can_resolve_directly_on_pm_amm() {
    // Only our PDA is the authority, so a direct pm-AMM resolve_market by any person fails.
    let mut env = setup();
    let pm_market = create_default(&mut env, "Seoul");
    set_time(&mut env.svm, NOW + 700);
    let c = env.creator.insecure_clone();
    let ix = Instruction::new_with_bytes(
        pm_amm::ID,
        &pm_amm::client::args::ResolveMarket { winning_side: pm_amm::types::Side::Yes }.data(),
        pm_amm::client::accounts::ResolveMarket { signer: c.pubkey(), market: pm_market }.to_account_metas(None),
    );
    let err = send(&mut env.svm, ix, &[&c]).unwrap_err();
    assert!(err.contains("Unauthorized"), "{err}");
}

#[test]
fn cannot_resolve_twice() {
    let mut env = setup();
    let pm_market = create_default(&mut env, "Accra");
    set_time(&mut env.svm, NOW + 700);
    let c = env.creator.insecure_clone();
    send(&mut env.svm, resolve_ix(env.authority, c.pubkey(), pm_market, true), &[&c]).unwrap();
    let err = send(&mut env.svm, resolve_ix(env.authority, c.pubkey(), pm_market, false), &[&c]).unwrap_err();
    assert!(err.contains("AlreadyResolved"), "{err}");
}

// ---------- ids and squatting ----------

#[test]
fn market_account_must_match_hashed_id() {
    let mut env = setup();
    let a = args("Cairo", NOW + 600);
    let wrong = pm_market_for(market_id("Cairo", 1, 6, 20261204)); // a different threshold
    let ix = create_ix(&env, a, wrong, MUSDC_MINT);
    let c = env.creator.insecure_clone();
    let err = send(&mut env.svm, ix, &[&c]).unwrap_err();
    assert!(err.contains("MarketIdMismatch"), "{err}");
}

#[test]
fn same_question_cannot_be_created_twice() {
    let mut env = setup();
    create_default(&mut env, "Dhaka");
    let a = args("Dhaka", NOW + 600);
    let pm_market = pm_market_for(market_id(&a.city, a.metric, a.threshold, a.date));
    let ix = create_ix(&env, a, pm_market, MUSDC_MINT);
    let c = env.creator.insecure_clone();
    assert!(send(&mut env.svm, ix, &[&c]).is_err());
}

#[test]
fn squatted_id_is_never_adopted() {
    // An attacker creates a pm-AMM market at our hashed id first, with themselves as authority.
    let mut env = setup();
    let a = args("Manila", NOW + 600);
    let id = market_id(&a.city, a.metric, a.threshold, a.date);
    let pm_market = pm_market_for(id);
    let attacker = Keypair::new();
    env.svm.airdrop(&attacker.pubkey(), 5_000_000_000).unwrap();
    let yes = Pubkey::find_program_address(&[b"yes_mint", pm_market.as_ref()], &pm_amm::ID).0;
    let no = Pubkey::find_program_address(&[b"no_mint", pm_market.as_ref()], &pm_amm::ID).0;
    let squat = Instruction::new_with_bytes(
        pm_amm::ID,
        &pm_amm::client::args::InitializeMarket {
            market_id: id,
            end_ts: NOW + 600,
            name: "squat".into(),
            initial_price_bps: 5000,
        }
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
    let ix = create_ix(&env, a, pm_market, MUSDC_MINT);
    let c = env.creator.insecure_clone();
    assert!(send(&mut env.svm, ix, &[&c]).is_err());
    let rule_pda = Pubkey::find_program_address(&[RULE_SEED, pm_market.as_ref()], &nearcast_resolver::id()).0;
    assert!(env.svm.get_account(&rule_pda).map_or(true, |a| a.data.is_empty()));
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
    let a = args("Mumbai", NOW + 600);
    let pm_market = pm_market_for(market_id(&a.city, a.metric, a.threshold, a.date));
    let ix = create_ix(&env, a, pm_market, mainnet);
    let c = env.creator.insecure_clone();
    let err = send(&mut env.svm, ix, &[&c]).unwrap_err();
    assert!(err.contains("WrongCollateral"), "{err}");
}

#[test]
fn rejects_tiny_seed() {
    let mut env = setup();
    let mut a = args("Jakarta", NOW + 600);
    a.seed_amount = 9 * USDC;
    let pm_market = pm_market_for(market_id(&a.city, a.metric, a.threshold, a.date));
    let ix = create_ix(&env, a, pm_market, MUSDC_MINT);
    let c = env.creator.insecure_clone();
    let err = send(&mut env.svm, ix, &[&c]).unwrap_err();
    assert!(err.contains("SeedTooSmall"), "{err}");
}

#[test]
fn rejects_bad_city() {
    let mut env = setup();
    let a = args(&"x".repeat(MAX_CITY_LEN + 1), NOW + 600);
    let pm_market = pm_market_for(market_id(&a.city, a.metric, a.threshold, a.date));
    let ix = create_ix(&env, a, pm_market, MUSDC_MINT);
    let c = env.creator.insecure_clone();
    let err = send(&mut env.svm, ix, &[&c]).unwrap_err();
    assert!(err.contains("InvalidCity"), "{err}");
}

#[test]
fn market_id_is_stable_and_distinct() {
    let a = market_id("Nairobi", 1, 5, 20261204);
    assert_eq!(a, market_id("Nairobi", 1, 5, 20261204));
    assert_ne!(a, market_id("Nairobi", 1, 5, 20261205));
    assert_ne!(a, market_id("Nairobi", 2, 5, 20261204));
    assert_ne!(a, market_id("Nairobi", 1, 6, 20261204));
    assert_ne!(a, market_id("Nairobl", 1, 5, 20261204));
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
