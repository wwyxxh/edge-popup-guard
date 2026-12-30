"""Generate rules/ad_rules.json for the Popup Guard declarativeNetRequest ruleset.

Keep this list focused on ad exchanges, popunder/popup networks and adult ad
networks. Main-frame blocking is intentional: it also stops an ad landing page
from loading if a popup slipped through window.open interception.
"""

from __future__ import annotations

import json
from pathlib import Path


DOMAINS = [
    # Major ad exchanges and display-ad networks
    "doubleclick.net",
    "googlesyndication.com",
    "googleadservices.com",
    "adservice.google.com",
    "adnxs.com",
    "adsrvr.org",
    "criteo.com",
    "criteo.net",
    "taboola.com",
    "outbrain.com",
    "revcontent.com",
    "mgid.com",
    "zergnet.com",
    "pubmatic.com",
    "rubiconproject.com",
    "openx.net",
    "casalemedia.com",
    "advertising.com",
    "adform.net",
    "smartadserver.com",
    "sharethrough.com",
    "teads.tv",
    "spotxchange.com",
    "spotx.tv",
    "loopme.me",
    "smaato.net",
    "amazon-adsystem.com",
    "adroll.com",
    "yieldmo.com",
    "indexww.com",
    "33across.com",
    "districtm.io",
    "gumgum.com",
    "media.net",
    "contextweb.com",
    "sovrn.com",
    "lijit.com",
    "rhythmone.com",
    "conversantmedia.com",
    "exponential.com",
    "tribalfusion.com",
    "adzerk.net",
    "bidswitch.net",
    "springserve.com",
    "tremorhub.com",
    "telaria.com",
    "freewheel.tv",
    # Popup and popunder networks
    "popads.net",
    "popcash.net",
    "propellerads.com",
    "onclickads.net",
    "onclkds.com",
    "clickadu.com",
    "adsterra.com",
    "adcash.com",
    "popmyads.com",
    "hilltopads.net",
    "hilltopads.com",
    "popunder.ru",
    "popunder.com",
    "popupads.com",
    "clickaine.com",
    "bidvertiser.com",
    # Adult ad networks
    "exoclick.com",
    "exosrv.com",
    "exdynsrv.com",
    "juicyads.com",
    "trafficjunky.com",
    "trafficjunky.net",
    "ero-advertising.com",
    "plugrush.com",
    "adxpansion.com",
    "realsrv.com",
    "trafficstars.com",
    "trafficfactory.biz",
    # Chinese ad networks
    "cpro.baidustatic.com",
    "pos.baidu.com",
    "tanx.com",
]

RESOURCE_TYPES = [
    "main_frame",
    "sub_frame",
    "stylesheet",
    "script",
    "image",
    "font",
    "object",
    "xmlhttprequest",
    "ping",
    "csp_report",
    "media",
    "websocket",
    "other",
]


def main() -> None:
    root = Path(__file__).resolve().parents[1]
    domains = list(dict.fromkeys(DOMAINS))
    rules = []
    for index, domain in enumerate(domains, start=1):
        rules.append(
            {
                "id": index,
                "priority": 1,
                "action": {"type": "block"},
                "condition": {
                    "urlFilter": f"||{domain}^",
                    "resourceTypes": RESOURCE_TYPES,
                },
            }
        )

    out = root / "rules" / "ad_rules.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(rules, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {len(rules)} rules to {out}")


if __name__ == "__main__":
    main()
