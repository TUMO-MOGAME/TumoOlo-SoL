//! Security review (docs/security-review.md): reproduction tests. Each test is named after its finding id (SR-xx).
//! They were written to PASS while each issue was present; after the fixes (see "Status after fixes" in the doc)
//! the assertions are flipped so each test now guards its fix: the attack FAILS. SR-03 is accepted by design.
//! Runs in LiteSVM (with precompiles) against pm-AMM and Metaplex dumped from devnet, like test_settle.rs.

use {
    anchor_lang::{
        prelude::Pubkey, solana_program::instruction::Instruction, AccountDeserialize, InstructionData,
        ToAccountMetas,
    },
    anchor_spl::associated_token::get_associated_token_address,
    base64::Engine,
    litesvm::LiteSVM,
    nearcast_resolver::{
        constants::*,
        instructions::CreateMarketArgs,
        pm_amm,
        state::{attest_message, decide, market_id, Comparison, Metric, RuleStatus},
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

struct Env {
    svm: LiteSVM,
    keeper: Keypair,
    authority: Pubkey,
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

/// A funded wallet holding 1,000 mUSDC (anyone can get devnet mUSDC from the pm-AMM faucet).
fn funded_wallet(svm: &mut LiteSVM) -> Keypair {
    let k = Keypair::new();
    svm.airdrop(&k.pubkey(), 10_000_000_000).unwrap();
    let mut tok = vec![0u8; 165];
    tok[0..32].copy_from_slice(MUSDC_MINT.as_ref());
    tok[32..64].copy_from_slice(k.pubkey().as_ref());
    tok[64..72].copy_from_slice(&(1_000 * USDC).to_le_bytes());
    tok[108] = 1;
    svm.set_account(
        get_associated_token_address(&k.pubkey(), &MUSDC_MINT),
        Account { lamports: 2_039_280, data: tok, owner: TOKEN_PROGRAM, executable: false, rent_epoch: 0 },
    )
    .unwrap();
    k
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

    let keeper = funded_wallet(&mut svm);
    let (authority, _) = Pubkey::find_program_address(&[AUTHORITY_SEED], &nearcast_resolver::id());
    svm.airdrop(&authority, 1_000_000_000).unwrap();

    // The keeper wallet is the config admin, as on devnet: only it may create markets (SR-01 fix).
    let admin = keeper.insecure_clone();
    let attester = Keypair::new();
    let ix = Instruction::new_with_bytes(
        nearcast_resolver::id(),
        &nearcast_resolver::instruction::InitConfig { attester: attester.pubkey() }.data(),
        nearcast_resolver::accounts::InitConfig {
            admin: admin.pubkey(),
            config: config_pda(),
            system_program: SYSTEM_PROGRAM,
        }
        .to_account_metas(None),
    );
    send_all(&mut svm, vec![ix], &[&admin]).expect("init_config");
    Env { svm, keeper, authority, attester }
}

fn metadata(mint: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[b"metadata", METAPLEX_PROGRAM_ID.as_ref(), mint.as_ref()], &METAPLEX_PROGRAM_ID)
        .0
}

fn rule_pda(pm_market: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[RULE_SEED, pm_market.as_ref()], &nearcast_resolver::id()).0
}

/// The market the keeper would open for "Will it rain >= 1 mm in Nairobi on 4 Dec?".
fn honest_args() -> CreateMarketArgs {
    CreateMarketArgs {
        city: "Nairobi".to_string(),
        lat_e2: -129,
        lon_e2: 3682,
        metric: Metric::RainMm,
        comparison: Comparison::AtLeast,
        threshold_e6: THRESHOLD,
        date: 20261204,
        end_ts: END,
        settle_after: SETTLE_AFTER,
        feed_hash: FEED,
        fallback_yes: false,
        name: "Will it rain in Nairobi on Fri 4 Dec?".to_string(),
        initial_price_bps: 5000,
        seed_amount: 10 * USDC,
    }
}

fn pm_market_of(a: &CreateMarketArgs) -> Pubkey {
    let id = market_id(&a.city, a.metric, a.comparison, a.threshold_e6, a.date);
    Pubkey::find_program_address(&[PM_MARKET_SEED, &id.to_le_bytes()], &pm_amm::ID).0
}

fn create_ix(authority: Pubkey, creator: Pubkey, a: CreateMarketArgs) -> Instruction {
    let pm_market = pm_market_of(&a);
    let yes = Pubkey::find_program_address(&[b"yes_mint", pm_market.as_ref()], &pm_amm::ID).0;
    let no = Pubkey::find_program_address(&[b"no_mint", pm_market.as_ref()], &pm_amm::ID).0;
    Instruction::new_with_bytes(
        nearcast_resolver::id(),
        &nearcast_resolver::instruction::CreateMarket { args: a }.data(),
        nearcast_resolver::accounts::CreateMarket {
            creator,
            config: config_pda(),
            authority,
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
            authority_collateral: get_associated_token_address(&authority, &MUSDC_MINT),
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

fn create(env: &mut Env, creator: &Keypair, a: CreateMarketArgs) -> Result<Pubkey, String> {
    let pm = pm_market_of(&a);
    let ix = create_ix(env.authority, creator.pubkey(), a);
    send_all(&mut env.svm, vec![ix], &[creator]).map(|_| pm)
}

fn read_rule(svm: &LiteSVM, pm_market: &Pubkey) -> MarketRule {
    MarketRule::try_deserialize(&mut svm.get_account(&rule_pda(pm_market)).unwrap().data.as_slice()).unwrap()
}

fn read_market(svm: &LiteSVM, pm_market: &Pubkey) -> pm_amm::accounts::Market {
    pm_amm::accounts::Market::try_deserialize(&mut svm.get_account(pm_market).unwrap().data.as_slice()).unwrap()
}

fn ed25519_ix(signer: &Keypair, msg: &[u8]) -> Instruction {
    let sig = signer.sign_message(msg);
    let (pk_off, sig_off) = (16u16, 48u16);
    let msg_off = sig_off + 64;
    let mut d = vec![1u8, 0u8];
    for v in [sig_off, u16::MAX, pk_off, u16::MAX, msg_off, msg.len() as u16, u16::MAX] {
        d.extend_from_slice(&v.to_le_bytes());
    }
    d.extend_from_slice(signer.pubkey().as_ref());
    d.extend_from_slice(sig.as_ref());
    d.extend_from_slice(msg);
    Instruction::new_with_bytes(ED25519_PROGRAM_ID, &d, vec![])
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

fn stranger(env: &mut Env) -> Keypair {
    let k = Keypair::new();
    env.svm.airdrop(&k.pubkey(), 1_000_000_000).unwrap();
    k
}

// ---------------------------------------------------------------------------------------------------------------
// SR-01 (HIGH) — FIXED: create_market is admin-only (`creator == config.admin`). Before the fix anyone who
// front-ran the keeper owned the canonical question with THEIR end_ts, settle_after, feed_hash and fallback side.
// Now the front-run fails with NotAdmin and the keeper's honest create goes through.
// ---------------------------------------------------------------------------------------------------------------

#[test]
fn sr01_front_run_create_hijacks_the_canonical_question() {
    let mut env = setup();
    let attacker = funded_wallet(&mut env.svm);

    // The attacker tries to submit the keeper's question first, changing only fields that are NOT in the id hash.
    let mut evil = honest_args();
    evil.feed_hash = [0xEE; 32];
    evil.fallback_yes = true;
    evil.end_ts = END + 2 * 24 * 3600;
    evil.settle_after = evil.end_ts + MAX_SETTLE_GAP_SECS;
    let err = create(&mut env, &attacker.insecure_clone(), evil).expect_err("attacker create must fail");
    assert!(err.contains("NotAdmin"), "{err}");
    assert!(env.svm.get_account(&rule_pda(&pm_market_of(&honest_args()))).map_or(true, |a| a.data.is_empty()));

    // The keeper (config admin) still creates the honest question, and the rule is entirely the keeper's.
    let keeper = env.keeper.insecure_clone();
    let pm = create(&mut env, &keeper, honest_args()).expect("keeper create succeeds");
    let r = read_rule(&env.svm, &pm);
    assert_eq!(r.creator, keeper.pubkey());
    assert_eq!((r.feed_hash, r.fallback_yes, r.end_ts, r.settle_after), (FEED, false, END, SETTLE_AFTER));
    assert_eq!(read_market(&env.svm, &pm).authority, env.authority);

    // And the real attester settles it from the real feed.
    set_time(&mut env.svm, SETTLE_AFTER + 60);
    let s = stranger(&mut env);
    let msg = attest_message(&pm, &FEED, 0, SETTLE_AFTER + 10);
    let ixs = vec![ed25519_ix(&env.attester, &msg), settle_ix(&env, s.pubkey(), pm, 0, SETTLE_AFTER + 10)];
    send_all(&mut env.svm, ixs, &[&s]).expect("honest settle");
    assert_eq!(read_rule(&env.svm, &pm).status, RuleStatus::Settled);
}

/// SR-01b — FIXED (two layers). 1) A squatter can no longer create any rule (admin only). 2) Even the admin can't
/// set settle_after before the measured day can possibly have ended: the program requires
/// `settle_after >= date 00:00 UTC + 10 h` (the end of `date` in UTC+14, the earliest any local day ends). The
/// exact per-city bound (local midnight + margin) is enforced by the keeper before it signs (keeper tests).
#[test]
fn sr01b_squatted_market_with_honest_feed_but_mid_day_settle_after_is_settleable() {
    let mut env = setup();
    let attacker = funded_wallet(&mut env.svm);
    let mut evil = honest_args();
    evil.end_ts = END + 12 * 3600;
    evil.settle_after = evil.end_ts;
    let err = create(&mut env, &attacker.insecure_clone(), evil).expect_err("attacker create must fail");
    assert!(err.contains("NotAdmin"), "{err}");

    // The admin can't make the same mistake either: date = today (2027-01-15, the clock is 08:00 UTC),
    // settle_after = end_ts = 09:00 UTC, while the day is still running everywhere on Earth.
    let day_start = 1_799_971_200; // 2027-01-15 00:00 UTC
    let mut early = honest_args();
    early.date = 20270115;
    early.end_ts = day_start + 9 * 3600;
    early.settle_after = early.end_ts;
    let keeper = env.keeper.insecure_clone();
    let err = create(&mut env, &keeper, early.clone()).expect_err("mid-day settle_after must fail");
    assert!(err.contains("InvalidSettleWindow"), "{err}");
    // At the earliest possible local day end (10:00 UTC) it is accepted.
    early.settle_after = day_start + EARLIEST_LOCAL_DAY_END_SECS;
    create(&mut env, &keeper, early).expect("settle_after at the earliest local day end");
}

// ---------------------------------------------------------------------------------------------------------------
// SR-02 (MEDIUM) — FIXED by SR-01: only the admin can create markets, so nobody else can make the authority PDA
// pay pm-AMM's rent (market, 2 mints, vault, 2 metadata).
// ---------------------------------------------------------------------------------------------------------------

#[test]
fn sr02_anyone_can_spend_the_authority_pda_sol() {
    let mut env = setup();
    let keeper = env.keeper.insecure_clone();
    create(&mut env, &keeper, honest_args()).expect("keeper create");

    let attacker = funded_wallet(&mut env.svm);
    let pda0 = env.svm.get_balance(&env.authority).unwrap();
    for i in 0..5 {
        let mut junk = honest_args();
        junk.city = format!("x{i}");
        let err = create(&mut env, &attacker.insecure_clone(), junk).expect_err("junk create must fail");
        assert!(err.contains("NotAdmin"), "{err}");
    }
    assert_eq!(env.svm.get_balance(&env.authority).unwrap(), pda0, "the PDA paid nothing for the attacker");
}

// ---------------------------------------------------------------------------------------------------------------
// SR-03 (LOW) — ACCEPTED by design: an attestation has no expiry/nonce/"latest" ordering; settle is
// first-valid-reading-wins. The keeper signs one reading per market per run and re-checks status first. This test
// documents the behaviour so a change to it is deliberate.
// ---------------------------------------------------------------------------------------------------------------

#[test]
fn sr03_any_previously_signed_reading_can_be_chosen_by_the_submitter() {
    let mut env = setup();
    let keeper = env.keeper.insecure_clone();
    let pm = create(&mut env, &keeper, honest_args()).expect("create");
    set_time(&mut env.svm, SETTLE_AFTER + 3600);
    // Two signed readings exist: an early one (0.9 mm -> NO) and a revised one (1.2 mm -> YES).
    let early = attest_message(&pm, &FEED, 900_000, SETTLE_AFTER + 10);
    let _revised = attest_message(&pm, &FEED, 1_200_000, SETTLE_AFTER + 3000);
    // An observer holding the early (stale) signature submits it; it is accepted, and the revision can never land.
    let s = stranger(&mut env);
    let ixs = vec![ed25519_ix(&env.attester, &early), settle_ix(&env, s.pubkey(), pm, 900_000, SETTLE_AFTER + 10)];
    send_all(&mut env.svm, ixs, &[&s]).expect("stale attestation accepted");
    let r = read_rule(&env.svm, &pm);
    assert_eq!((r.settled_value_e6, r.yes_won), (900_000, false));
}

// ---------------------------------------------------------------------------------------------------------------
// SR-NA-1 (NOT AN ISSUE): decide() / value scaling cannot overflow: |i64| * 1e12 < 9.3e30 << i128::MAX (1.7e38).
// ---------------------------------------------------------------------------------------------------------------

#[test]
fn sr_na1_decide_handles_extreme_values_without_overflow() {
    let e12 = 10_i128.pow(12);
    for (v, t) in [(i64::MAX, i64::MAX), (i64::MIN, i64::MIN), (i64::MAX, i64::MIN), (i64::MIN, i64::MAX)] {
        assert_eq!(decide(v as i128 * e12, t, Comparison::AtLeast), v >= t);
        assert_eq!(decide(v as i128 * e12, t, Comparison::Below), v < t);
    }
    // And on-chain: an extreme attested value settles without a panic.
    let mut env = setup();
    let keeper = env.keeper.insecure_clone();
    let pm = create(&mut env, &keeper, honest_args()).expect("create");
    set_time(&mut env.svm, SETTLE_AFTER + 60);
    let s = stranger(&mut env);
    let msg = attest_message(&pm, &FEED, i64::MIN, SETTLE_AFTER);
    let ixs = vec![ed25519_ix(&env.attester, &msg), settle_ix(&env, s.pubkey(), pm, i64::MIN, SETTLE_AFTER)];
    send_all(&mut env.svm, ixs, &[&s]).expect("extreme value settles");
    assert!(!read_rule(&env.svm, &pm).yes_won);
}
