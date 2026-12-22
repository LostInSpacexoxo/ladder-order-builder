# Ladder order builder 0.1.0

## Goal

Provide a Node 20+ ESM library and CLI to preview and explicitly place scaled spot and linear perpetual limit orders through six Siebly SDKs.

## Decisions

- Resolve instruments from public venue metadata. Keep quote, price, lot and contract conversions in decimal arithmetic. Treat USD, USDC and USDT notionals as estimated USD at parity.
- Keep planning pure and dry runs keyless. Require supported instruments, valid rules, fresh client IDs, explicit live opt-in and credentials for submission.
- Hold an exclusive ledger lock across the account preflight and execution. Persist attempts before sending. Stop after ambiguous outcomes, retain evidence for reconciliation, and restrict cancellation to journaled orders.
- Provide a deterministic Gate spot fixture. Separate offline verification from the opt-in public market smoke runner.

## Acceptance criteria and tests

Cover all six adapters in both markets, distributions, scales, rounding, minimums, caps, interruption, disclosure, ledger contention, scoped cancellation and CLI behavior with offline tests. Verify typechecking, npm packaging and a clean tarball installation. Capture fixture output for the README. Do not contact production exchange services during development.

## Implementation notes

Coinbase linear perpetuals use Global Derivatives. HTX uses V5 one-way cross-margin orders. Gate futures requests decimal-size metadata. Count open orders again before each remaining rung. Writers sharing a ledger serialize locally. Other account clients can change the exchange count between a read and a submission.

Bind journal entries to a fingerprint of the venue credential identifier. An ambiguous submission blocks further placements for that account in the ledger pending reconciliation. A failed cancellation retains its exchange ID while other recorded cancellations proceed. Test the public smoke command using twelve mocked markets under the network block.
