#!/bin/sh
# Packs tizen/ into an unsigned Samsung TV app: dist-tizen/Finnhub.wgt.
# A TV only installs a signed one; tizen/README.md has the signing and install steps.
set -e
cd "$(dirname "$0")/.."
mkdir -p dist-tizen
rm -f dist-tizen/Finnhub.wgt
(cd tizen && zip -q -X ../dist-tizen/Finnhub.wgt config.xml index.html icon.png)
echo "Built dist-tizen/Finnhub.wgt (unsigned)"
