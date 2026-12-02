//! Keeper-attested settle ("trusted fallback (admin key)"): the attester signs a RAW reading with ed25519, the
//! transaction carries the native Ed25519 verify instruction right before `settle_attested`, and the program
//! decides the side. Runs in LiteSVM (with precompiles) against pm-AMM and Metaplex dumped from devnet.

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
        state::{attest_message, market_id, Comparison, Config, Metric, RuleStatus},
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
const END: i64 = NOW + 600;
const SETTLE_AFTER: i64 = END + 6 * 3600;
const FEED: [u8; 32] = [7u8; 32];
const THRESHOLD: i64 = 1_000_000; // 1 mm

// ---------- environment ----------

struct Env {
    svm: LiteSVM,
    creator: Keypair,
    authority: Pubkey,
    admin: Keypair,
    attester: Keypair,
}

fn fixtures() -> std::path::PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures")
}

fn set_time(svm: &mut LiteSVM, ts: i64) {
    let mut c: Clock = svm.get_sysvar();
    c.unix_timestamp = ts;
    svm.set_sysvar(&c);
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

/// Sends `[cu_limit, ..ixs]`. Returns Ok(logs) or Err(debug string including the logs).
fn send_all(svm: &mut LiteSVM, ixs: Vec<Instruction>, signers: &[&Keypair]) -> Result<Vec<String>, String> {
    svm.expire_blockhash();
    let payer = signers[0].pubkey();
    let mut all = vec![cu_limit()];
    all.extend(ixs);
    let msg = Message::new_with_blockhash(&all, Some(&payer), &svm.latest_blockhash());
    let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), signers).unwrap();
    match svm.send_transaction(tx) {
        Ok(meta) => Ok(meta.logs),
        Err(e) => Err(format!("{:?}\n{}", e.err, e.meta.logs.join("\n"))),
    }
}

fn config_pda() -> Pubkey {
    Pubkey::find_program_address(&[CONFIG_SEED], &nearcast_resolver::id()).0
}

fn init_config_ix(admin: Pubkey, attester: Pubkey) -> Instruction {
    Instruction::new_with_bytes(
        nearcast_resolver::id(),
        &nearcast_resolver::instruction::InitConfig { attester }.data(),
        nearcast_resolver::accounts::InitConfig { admin, config: config_pda(), system_program: SYSTEM_PROGRAM }
            .to_account_metas(None),
    )
}

fn set_attester_ix(admin: Pubkey, attester: Pubkey) -> Instruction {
    Instruction::new_with_bytes(
        nearcast_resolver::id(),
        &nearcast_resolver::instruction::SetAttester { attester }.data(),
        nearcast_resolver::accounts::SetAttester { admin, config: config_pda() }.to_account_metas(None),
    )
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

    let json: serde_json::Value =
        serde_json::from_slice(&std::fs::read(fixtures().join("musdc_mint.json")).unwrap()).unwrap();
    let data = base64::engine::general_purpose::STANDARD
        .decode(json["account"]["data"][0].as_str().unwrap())
        .unwrap();
    svm.set_account(
        MUSDC_MINT,
        Account { lamports: 1_461_600, data, owner: TOKEN_PROGRAM, executable: false, rent_epoch: 0 },
    )
    .unwrap();
    set_time(&mut svm, NOW);

    let creator = Keypair::new();
    svm.airdrop(&creator.pubkey(), 10_000_000_000).unwrap();
    let mut tok = vec![0u8; 165];
    tok[0..32].copy_from_slice(MUSDC_MINT.as_ref());
    tok[32..64].copy_from_slice(creator.pubkey().as_ref());
    tok[64..72].copy_from_slice(&(1_000 * USDC).to_le_bytes());
    tok[108] = 1;
    svm.set_account(
        get_associated_token_address(&creator.pubkey(), &MUSDC_MINT),
        Account { lamports: 2_039_280, data: tok, owner: TOKEN_PROGRAM, executable: false, rent_epoch: 0 },
    )
    .unwrap();

    let (authority, _) = Pubkey::find_program_address(&[AUTHORITY_SEED], &nearcast_resolver::id());
    svm.airdrop(&authority, 1_000_000_000).unwrap();

    // The market creator is the config admin: only the admin may create markets (SR-01).
    let admin = creator.insecure_clone();
    let attester = Keypair::new(); // signs off-chain only; never needs SOL
    send_all(&mut svm, vec![init_config_ix(admin.pubkey(), attester.pubkey())], &[&admin]).expect("init_config");
    Env { svm, creator, authority, admin, attester }
}

fn stranger(env: &mut Env) -> Keypair {
    let k = Keypair::new();
    env.svm.airdrop(&k.pubkey(), 1_000_000_000).unwrap();
    k
}

// ---------- markets ----------

fn metadata(mint: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[b"metadata", METAPLEX_PROGRAM_ID.as_ref(), mint.as_ref()], &METAPLEX_PROGRAM_ID)
        .0
}

fn rule_pda(pm_market: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[RULE_SEED, pm_market.as_ref()], &nearcast_resolver::id()).0
}

fn create(env: &mut Env, city: &str, comparison: Comparison) -> Pubkey {
    let a = CreateMarketArgs {
        city: city.to_string(),
        lat_e2: -129,
        lon_e2: 3682,
        metric: Metric::RainMm,
        comparison,
        threshold_e6: THRESHOLD,
        date: 20261204,
        end_ts: END,
        settle_after: SETTLE_AFTER,
        feed_hash: FEED,
        fallback_yes: false,
        name: format!("Rain in {city}?"),
        initial_price_bps: 5000,
        seed_amount: 50 * USDC,
    };
    let id = market_id(&a.city, a.metric, a.comparison, a.threshold_e6, a.date);
    let pm_market = Pubkey::find_program_address(&[PM_MARKET_SEED, &id.to_le_bytes()], &pm_amm::ID).0;
    let creator = env.creator.pubkey();
    let yes = Pubkey::find_program_address(&[b"yes_mint", pm_market.as_ref()], &pm_amm::ID).0;
    let no = Pubkey::find_program_address(&[b"no_mint", pm_market.as_ref()], &pm_amm::ID).0;
    let ix = Instruction::new_with_bytes(
        nearcast_resolver::id(),
        &nearcast_resolver::instruction::CreateMarket { args: a }.data(),
        nearcast_resolver::accounts::CreateMarket {
            creator,
            config: config_pda(),
            authority: env.authority,
            rule: rule_pda(&pm_market),
            pm_market,
            collateral_mint: MUSDC_MINT,
            yes_mint: yes,
            no_mint: no,
            vault: Pubkey::find_program_address(&[b"vault", pm_market.as_ref()], &pm_amm::ID).0,
            yes_metadata: metadata(&yes),
            no_metadata: metadata(&no),
            creator_collateral: get_associated_token_address(&creator, &MUSDC_MINT),
            lp_position: Pubkey::find_program_address(&[b"lp", pm_market.as_ref(), creator.as_ref()], &pm_amm::ID)
                .0,
            authority_collateral: get_associated_token_address(&env.authority, &MUSDC_MINT),
            token_metadata_program: METAPLEX_PROGRAM_ID,
            pm_amm_program: pm_amm::ID,
            system_program: SYSTEM_PROGRAM,
            token_program: TOKEN_PROGRAM,
            associated_token_program: ATA_PROGRAM,
            rent: RENT_SYSVAR,
        }
        .to_account_metas(None),
    );
    let c = env.creator.insecure_clone();
    send_all(&mut env.svm, vec![ix], &[&c]).expect("create_market");
    pm_market
}

fn read_rule(svm: &LiteSVM, pm_market: &Pubkey) -> MarketRule {
    MarketRule::try_deserialize(&mut svm.get_account(&rule_pda(pm_market)).unwrap().data.as_slice()).unwrap()
}

fn read_config(svm: &LiteSVM) -> Config {
    Config::try_deserialize(&mut svm.get_account(&config_pda()).unwrap().data.as_slice()).unwrap()
}

fn read_market(svm: &LiteSVM, pm_market: &Pubkey) -> pm_amm::accounts::Market {
    pm_amm::accounts::Market::try_deserialize(&mut svm.get_account(pm_market).unwrap().data.as_slice()).unwrap()
}

// ---------- ed25519 + settle instructions ----------

const ED_DATA_START: u16 = 16; // 2-byte header + one 14-byte offsets struct

/// Raw Ed25519 verify instruction with explicit offsets and instruction indexes (u16::MAX = this instruction).
/// Layout after the header: pubkey (32) | signature (64) | message.
fn ed25519_ix_raw(pubkey: &[u8], sig: &[u8], msg: &[u8], idx: [u16; 3]) -> Instruction {
    let pk_off = ED_DATA_START;
    let sig_off = pk_off + 32;
    let msg_off = sig_off + 64;
    let mut d = vec![1u8, 0u8];
    for v in [sig_off, idx[0], pk_off, idx[1], msg_off, msg.len() as u16, idx[2]] {
        d.extend_from_slice(&v.to_le_bytes());
    }
    d.extend_from_slice(pubkey);
    d.extend_from_slice(sig);
    d.extend_from_slice(msg);
    Instruction::new_with_bytes(ED25519_PROGRAM_ID, &d, vec![])
}

fn ed25519_ix(signer: &Keypair, msg: &[u8]) -> Instruction {
    let sig = signer.sign_message(msg);
    ed25519_ix_raw(signer.pubkey().as_ref(), sig.as_ref(), msg, [u16::MAX; 3])
}

fn settle_ix(env: &Env, caller: Pubkey, pm_market: Pubkey, value_e6: i64, observed_at: i64) -> Instruction {
    Instruction::new_with_bytes(
        nearcast_resolver::id(),
        &nearcast_resolver::instruction::SettleAttested { value_e6, observed_at }.data(),
        nearcast_resolver::accounts::SettleAttested {
            caller,
            config: config_pda(),
            authority: env.authority,
            rule: rule_pda(&pm_market),
            pm_market,
            instructions: solana_instructions_sysvar::ID,
            pm_amm_program: pm_amm::ID,
        }
        .to_account_metas(None),
    )
}

/// Signs `(pm_market, FEED, value, observed_at)` with `signer` and submits `[ed25519, settle]`.
fn settle_signed_by(env: &mut Env, signer: &Keypair, pm_market: Pubkey, value_e6: i64, observed_at: i64) -> Result<Vec<String>, String> {
    let msg = attest_message(&pm_market, &FEED, value_e6, observed_at);
    let s = stranger(env); // anyone may submit
    let ixs = vec![ed25519_ix(signer, &msg), settle_ix(env, s.pubkey(), pm_market, value_e6, observed_at)];
    send_all(&mut env.svm, ixs, &[&s])
}

fn settle(env: &mut Env, pm_market: Pubkey, value_e6: i64) -> Result<Vec<String>, String> {
    let a = env.attester.insecure_clone();
    settle_signed_by(env, &a, pm_market, value_e6, SETTLE_AFTER + 60)
}

fn expect_err(r: Result<Vec<String>, String>, code: &str) {
    let err = r.expect_err(&format!("expected {code}"));
    assert!(err.contains(code), "expected {code}: {err}");
}

// ---------- happy paths ----------

#[test]
fn init_config_stores_admin_and_attester_and_runs_once() {
    let mut env = setup();
    let c = read_config(&env.svm);
    assert_eq!(c.admin, env.admin.pubkey());
    assert_eq!(c.attester, env.attester.pubkey());
    let s = stranger(&mut env);
    assert!(send_all(&mut env.svm, vec![init_config_ix(s.pubkey(), s.pubkey())], &[&s]).is_err());
    assert_eq!(read_config(&env.svm).admin, env.admin.pubkey());
}

#[test]
fn attested_reading_settles_yes() {
    let mut env = setup();
    let m = create(&mut env, "Nairobi", Comparison::AtLeast);
    set_time(&mut env.svm, SETTLE_AFTER + 120);
    let logs = settle(&mut env, m, 3_000_000).expect("settle"); // 3 mm >= 1 mm

    let r = read_rule(&env.svm, &m);
    assert_eq!(r.status, RuleStatus::Settled);
    assert_eq!(r.settled_value_e6, 3_000_000);
    assert!(r.yes_won);
    let p = read_market(&env.svm, &m);
    assert!(p.resolved);
    assert!(logs.iter().any(|l| l.starts_with("Program data:")), "MarketResolved event: {logs:?}");
}

#[test]
fn attested_reading_settles_no_and_threshold_is_inclusive() {
    let mut env = setup();
    let m_no = create(&mut env, "Lagos", Comparison::AtLeast);
    let m_edge = create(&mut env, "Accra", Comparison::AtLeast);
    let m_below = create(&mut env, "Lima", Comparison::Below);
    set_time(&mut env.svm, SETTLE_AFTER + 120);
    settle(&mut env, m_no, 999_999).expect("settle no"); // just under 1 mm -> NO
    settle(&mut env, m_edge, THRESHOLD).expect("settle edge"); // exactly 1 mm -> YES (AtLeast)
    settle(&mut env, m_below, THRESHOLD).expect("settle below"); // exactly 1 mm -> NO (Below is strict)

    let r = read_rule(&env.svm, &m_no);
    assert_eq!((r.status, r.yes_won, r.settled_value_e6), (RuleStatus::Settled, false, 999_999));
    // pm-AMM agrees: all resolved, NO and YES markets with different winning sides.
    let (p_no, p_edge, p_below) =
        (read_market(&env.svm, &m_no), read_market(&env.svm, &m_edge), read_market(&env.svm, &m_below));
    assert!(p_no.resolved && p_edge.resolved && p_below.resolved);
    assert_ne!(p_no.winning_side, p_edge.winning_side);
    assert_eq!(p_no.winning_side, p_below.winning_side);
    assert!(read_rule(&env.svm, &m_edge).yes_won);
    assert!(!read_rule(&env.svm, &m_below).yes_won);
}

// ---------- who signed, and what ----------

#[test]
fn rejects_wrong_attester_key() {
    let mut env = setup();
    let m = create(&mut env, "Cairo", Comparison::AtLeast);
    set_time(&mut env.svm, SETTLE_AFTER + 120);
    let impostor = Keypair::new();
    expect_err(settle_signed_by(&mut env, &impostor, m, 3_000_000, SETTLE_AFTER + 60), "WrongAttester");
    assert_eq!(read_rule(&env.svm, &m).status, RuleStatus::Open);
}

#[test]
fn rejects_signature_over_a_different_value_market_feed_or_time() {
    let mut env = setup();
    let m = create(&mut env, "Dhaka", Comparison::AtLeast);
    let other = create(&mut env, "Seoul", Comparison::AtLeast);
    set_time(&mut env.svm, SETTLE_AFTER + 120);
    let obs = SETTLE_AFTER + 60;
    let signed = [
        attest_message(&m, &FEED, 0, obs),                // signed 0 mm, submits 3 mm
        attest_message(&other, &FEED, 3_000_000, obs),    // signed for another market
        attest_message(&m, &[8u8; 32], 3_000_000, obs),   // signed for another feed
        attest_message(&m, &FEED, 3_000_000, obs + 1),    // signed another time
    ];
    for msg in signed {
        let s = stranger(&mut env);
        let ixs = vec![ed25519_ix(&env.attester, &msg), settle_ix(&env, s.pubkey(), m, 3_000_000, obs)];
        expect_err(send_all(&mut env.svm, ixs, &[&s]), "AttestationMismatch");
    }
    assert_eq!(read_rule(&env.svm, &m).status, RuleStatus::Open);
}

#[test]
fn rejects_missing_ed25519_instruction() {
    let mut env = setup();
    let m = create(&mut env, "Berlin", Comparison::AtLeast);
    set_time(&mut env.svm, SETTLE_AFTER + 120);
    let s = stranger(&mut env);
    let ix = settle_ix(&env, s.pubkey(), m, 3_000_000, SETTLE_AFTER + 60);
    expect_err(send_all(&mut env.svm, vec![ix], &[&s]), "MissingAttestation");
}

#[test]
fn rejects_ed25519_not_immediately_before() {
    // A valid attestation earlier in the transaction does not count; it must sit right before settle.
    let mut env = setup();
    let m = create(&mut env, "Paris", Comparison::AtLeast);
    set_time(&mut env.svm, SETTLE_AFTER + 120);
    let s = stranger(&mut env);
    let msg = attest_message(&m, &FEED, 3_000_000, SETTLE_AFTER + 60);
    let ixs = vec![ed25519_ix(&env.attester, &msg), cu_limit_noop(), settle_ix(&env, s.pubkey(), m, 3_000_000, SETTLE_AFTER + 60)];
    expect_err(send_all(&mut env.svm, ixs, &[&s]), "MissingAttestation");
}

/// A harmless ComputeBudget instruction (set heap frame to the default 32 KiB).
fn cu_limit_noop() -> Instruction {
    let mut data = vec![1u8];
    data.extend_from_slice(&(32u32 * 1024).to_le_bytes());
    Instruction::new_with_bytes(
        anchor_lang::prelude::pubkey!("ComputeBudget111111111111111111111111111111"),
        &data,
        vec![],
    )
}

#[test]
fn rejects_offsets_pointing_at_another_instruction() {
    // Classic spoof: the precompile verifies the attacker's key, read from ANOTHER instruction, while the
    // ed25519 instruction's own bytes at the same offset hold the attester key. A checker that ignores
    // `*_instruction_index` would see the attester's key over the right message and settle.
    let mut env = setup();
    let m = create(&mut env, "Tokyo", Comparison::AtLeast);
    set_time(&mut env.svm, SETTLE_AFTER + 120);
    let obs = SETTLE_AFTER + 60;
    let msg = attest_message(&m, &FEED, 3_000_000, obs);
    let attacker = Keypair::new();

    // Index 1: a valid, self-contained ed25519 ix that carries the attacker's pubkey at offset 16.
    let carrier = ed25519_ix(&attacker, b"anything");
    // Index 2: signature by the attacker over our message; pubkey taken from instruction 1.
    let sig = attacker.sign_message(&msg);
    let spoof = ed25519_ix_raw(env.attester.pubkey().as_ref(), sig.as_ref(), &msg, [u16::MAX, 1, u16::MAX]);

    // Sanity: the precompile alone accepts this pair, so only our offset check stops it.
    let s = stranger(&mut env);
    send_all(&mut env.svm, vec![carrier.clone(), spoof.clone()], &[&s]).expect("precompile accepts spoof pair");

    let s = stranger(&mut env);
    let ixs = vec![carrier, spoof, settle_ix(&env, s.pubkey(), m, 3_000_000, obs)];
    expect_err(send_all(&mut env.svm, ixs, &[&s]), "BadAttestation");
    assert_eq!(read_rule(&env.svm, &m).status, RuleStatus::Open);
}

#[test]
fn rejects_ed25519_with_two_signatures() {
    let mut env = setup();
    let m = create(&mut env, "Rome", Comparison::AtLeast);
    set_time(&mut env.svm, SETTLE_AFTER + 120);
    let obs = SETTLE_AFTER + 60;
    let mut ix = ed25519_ix(&env.attester, &attest_message(&m, &FEED, 3_000_000, obs));
    ix.data[0] = 2; // claims two signatures (the precompile then rejects the short data, or we do)
    let s = stranger(&mut env);
    let settle = settle_ix(&env, s.pubkey(), m, 3_000_000, obs);
    assert!(send_all(&mut env.svm, vec![ix, settle], &[&s]).is_err());
    assert_eq!(read_rule(&env.svm, &m).status, RuleStatus::Open);
}

#[test]
fn bad_signature_fails_the_whole_transaction() {
    let mut env = setup();
    let m = create(&mut env, "Oslo", Comparison::AtLeast);
    set_time(&mut env.svm, SETTLE_AFTER + 120);
    let obs = SETTLE_AFTER + 60;
    let mut ix = ed25519_ix(&env.attester, &attest_message(&m, &FEED, 3_000_000, obs));
    ix.data[(ED_DATA_START + 32) as usize] ^= 1; // flip a signature bit
    let s = stranger(&mut env);
    let settle = settle_ix(&env, s.pubkey(), m, 3_000_000, obs);
    assert!(send_all(&mut env.svm, vec![ix, settle], &[&s]).is_err());
    assert_eq!(read_rule(&env.svm, &m).status, RuleStatus::Open);
}

// ---------- timing ----------

#[test]
fn rejects_settle_before_settle_after() {
    let mut env = setup();
    let m = create(&mut env, "Mumbai", Comparison::AtLeast);
    for t in [END, SETTLE_AFTER - 1] {
        set_time(&mut env.svm, t);
        let a = env.attester.insecure_clone();
        expect_err(settle_signed_by(&mut env, &a, m, 3_000_000, SETTLE_AFTER), "TooEarly");
    }
}

#[test]
fn rejects_reading_observed_before_settle_after() {
    let mut env = setup();
    let m = create(&mut env, "Jakarta", Comparison::AtLeast);
    set_time(&mut env.svm, SETTLE_AFTER + 120);
    let a = env.attester.insecure_clone();
    expect_err(settle_signed_by(&mut env, &a, m, 3_000_000, SETTLE_AFTER - 1), "ReadingTooEarly");
    // observed exactly at settle_after is fine
    settle_signed_by(&mut env, &a, m, 3_000_000, SETTLE_AFTER).expect("observed at settle_after");
}

#[test]
fn rejects_settle_once_the_fallback_window_opens() {
    let mut env = setup();
    let m = create(&mut env, "Manila", Comparison::AtLeast);
    set_time(&mut env.svm, SETTLE_AFTER + FALLBACK_DELAY_SECS);
    expect_err(settle(&mut env, m, 3_000_000), "SettleWindowClosed");
    // one second earlier is still inside the window
    set_time(&mut env.svm, SETTLE_AFTER + FALLBACK_DELAY_SECS - 1);
    settle(&mut env, m, 3_000_000).expect("last second of the window");
}

// ---------- once only ----------

fn fallback_ix(env: &Env, caller: Pubkey, pm_market: Pubkey) -> Instruction {
    Instruction::new_with_bytes(
        nearcast_resolver::id(),
        &nearcast_resolver::instruction::ResolveFallback {}.data(),
        nearcast_resolver::accounts::ResolveFallback {
            caller,
            authority: env.authority,
            rule: rule_pda(&pm_market),
            pm_market,
            pm_amm_program: pm_amm::ID,
        }
        .to_account_metas(None),
    )
}

#[test]
fn settles_only_once_and_first_reading_wins() {
    let mut env = setup();
    let m = create(&mut env, "Dakar", Comparison::AtLeast);
    set_time(&mut env.svm, SETTLE_AFTER + 120);
    settle(&mut env, m, 3_000_000).expect("first");
    expect_err(settle(&mut env, m, 0), "AlreadyResolved"); // a later "revision" is ignored
    let r = read_rule(&env.svm, &m);
    assert_eq!((r.settled_value_e6, r.yes_won), (3_000_000, true));

    // and the fallback can't overwrite it later
    set_time(&mut env.svm, SETTLE_AFTER + FALLBACK_DELAY_SECS);
    let s = stranger(&mut env);
    let fb = fallback_ix(&env, s.pubkey(), m);
    expect_err(send_all(&mut env.svm, vec![fb], &[&s]), "AlreadyResolved");
}

#[test]
fn rejects_settle_after_fallback_resolved() {
    let mut env = setup();
    let m = create(&mut env, "Quito", Comparison::AtLeast);
    set_time(&mut env.svm, SETTLE_AFTER + FALLBACK_DELAY_SECS);
    let s = stranger(&mut env);
    let fb = fallback_ix(&env, s.pubkey(), m);
    send_all(&mut env.svm, vec![fb], &[&s]).expect("fallback");
    expect_err(settle(&mut env, m, 3_000_000), "AlreadyResolved");
    assert_eq!(read_rule(&env.svm, &m).status, RuleStatus::FallbackResolved);
}

// ---------- admin ----------

#[test]
fn only_admin_can_set_attester_and_rotation_takes_effect() {
    let mut env = setup();
    let s = stranger(&mut env);
    let err = send_all(&mut env.svm, vec![set_attester_ix(s.pubkey(), s.pubkey())], &[&s]).unwrap_err();
    assert!(err.contains("NotAdmin"), "{err}");
    assert_eq!(read_config(&env.svm).attester, env.attester.pubkey());

    let m = create(&mut env, "Kigali", Comparison::AtLeast);
    let new_attester = Keypair::new();
    let admin = env.admin.insecure_clone();
    send_all(&mut env.svm, vec![set_attester_ix(admin.pubkey(), new_attester.pubkey())], &[&admin]).expect("rotate");
    assert_eq!(read_config(&env.svm).attester, new_attester.pubkey());

    set_time(&mut env.svm, SETTLE_AFTER + 120);
    expect_err(settle(&mut env, m, 3_000_000), "WrongAttester"); // the old key no longer works
    settle_signed_by(&mut env, &new_attester, m, 3_000_000, SETTLE_AFTER + 60).expect("new key settles");
}
