# Translations: what a native speaker should check

All 7 non-English locales (es, fr, pt, ar, hi, zh, sw) were machine-drafted on 2 Dec 2026 and are labelled on every page
("machine-translated, not yet reviewed"). English is the reference. Tests guarantee every locale has the same keys,
placeholders, valid ICU plurals and unchanged brand names. Meaning and tone still need a human. Notes below are from
the translating agent.

## Every locale
- `{day}` already contains the weekday ("Thu 3 Dec"), so "el {day}" / "le {day}" / "em {day}" / "tarehe {day}" may read
  oddly (`market.question.*`, `market.rule.*`).
- The voice agent's tools pass English YES/NO; locales that translate YES/NO (ar, zh, sw) mix languages there.

## es
- "acciones" for shares may read like company stock; "billetera" (Latin America) vs "cartera" (Spain).
- "deslizamiento" (slippage) is jargon. `wallet.funding` writes "1,000" where most readers expect "1.000".
- `privacy.sections.officer.heading` "Responsable de la información" may be confused with the responsible party.
- "formulario de la operación" for the trade ticket.

## pt (Brazilian)
- "cotas" (shares), "liquidez inicial" (seeding), "slippage (variação de preço)".
- `trade.invalidAmount` example "12.5"; Brazilians type "12,5". `home.lede` "roça" is informal ("fazenda" is neutral).
- `privacy.sections.officer.heading` "Encarregado de informações" follows the LGPD term; legal check.

## fr
- `market.question.TempMaxC/TempMinC` treat every city as feminine ("atteindra-t-elle").
- "se résout en {side}" is technical; "Échanger" for redeem may be confused with trading ("racheter"?).
- Privacy terms "responsable du traitement / de l'information"; legal check.

## ar
- «نعم»/«لا» for YES/NO everywhere (some prefer Latin YES/NO). "سوق" treated as feminine.
- Check the plural forms: `markets.count`, `city.results`, `stats.updated`, `agent.timeLeftLabel`, `stats.howCapped`.
  Strings without ICU plurals read wrong for 2 and for 3–10: `stats.externalWalletsNote`, `stats.marketsNote`,
  `markets.movedUp/movedDown`, `trade.redeem`.
- Terms: keeper "الحارس", admin key "مفتاح مسؤول", slippage "الانزلاق السعري", faucet "صنبور".
- `meta.description` adds a short explanation of oracles that the English doesn't have.

## hi
- Loanwords "क्लेम" (claim) and "स्लिपेज" (slippage). `stats.side.*` is in the past tense.
- "authority PDA", "resolver" and "swap" are left in English in `stats.*`.
- Check the structure of `market.settlesAuto` ("भरोसेमंद बैकअप कुंजी (एक एडमिन कुंजी)"). Seoul is "सियोल" (avoids "SOL").

## zh
- “是”/“否” in quotes for YES/NO (many crypto apps keep YES/NO).
- `markets.movedUp/movedDown` use 个百分点; confirm. Terms: keeper 守护程序, seeding 初始注资, title 数据一览.

## sw
- NDIYO/HAPANA for YES/NO. Settle and resolve are both "kuamuliwa".
- Coined terms: "utelezi wa bei" (slippage), "bomba" (faucet), "mlinzi" (keeper), "Mtaji wa kuanzisha" (seeding).
- Word order in `market.countdownDays/Hours`; "tarehe {day}" reads "tarehe Alhamisi 3 Des".

## Changed 2 Dec ~16:00 UTC (machine-drafted again; please review)
After the judge review, three strings were reworded in all 8 locales so they no longer overclaim:
`meta.description` (no "settled by oracles, not by an admin"), the last sentence of `market.settlesAuto`
("nobody chooses the side, but today you trust that key…"), `privacy.sections.operators.items.data` (Switchboard
removed; only the keeper calls the data sources) and `privacy.sections.collect.items.faucet` (adds our own sponsor's
in-memory per-IP limit).
