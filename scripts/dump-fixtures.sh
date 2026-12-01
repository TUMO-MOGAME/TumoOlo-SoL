# Run inside WSL after wsl-env.sh. Dumps the real devnet programs/accounts our LiteSVM tests load.
set -e
F=/mnt/c/Users/tumom/Hackathons/nearcast/tests/fixtures
mkdir -p "$F"
solana program dump -u devnet GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y "$F/pm_amm.so"
solana program dump -u devnet metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s "$F/mpl_token_metadata.so"
solana account -u devnet 3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ --output json -o "$F/musdc_mint.json" >/dev/null
ls -la "$F"
