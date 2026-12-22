# Market Lab Local Companion (Optional)

This folder bundles the full MIT-licensed [heysanjeevv/market-lab](https://github.com/heysanjeevv/market-lab) local Python dashboard for users who want features that require a local backend server (cannot run on static GitHub Pages):

- Live read-only tick feeds from 12 Indian brokers (Angel One, Zerodha, Upstox, Dhan, Groww, FYERS, Kotak Neo, 5paisa, mStock, Shoonya, Flattrade, Paytm Money)
- 1m / 5m / 15m / 60m intraday charts, 39 intraday strategy backtests, and live 5-minute Smart Money recording
- Live Google News RSS policy/results tagging & Wikipedia company lookup

## Run Locally

- **Mac / Linux:** `bash install.sh && bash run.sh` (opens `http://localhost:8810`)
- **Windows:** double-click `install.bat`, then `run.bat`

All API keys stay strictly on your own computer in `data/settings.json` (gitignored). This folder is **excluded** from GitHub Pages deployments.
