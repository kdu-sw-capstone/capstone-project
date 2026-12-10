"""Optional real Chromium receiver for the isolated MySQL grayscale test."""
import json
import os
from pathlib import Path
import shutil
import tempfile

from playwright.sync_api import sync_playwright


def run():
    origin = os.environ["FOCURVE_SMOKE_ORIGIN"]
    assert origin.startswith("http://127.0.0.1:")
    settings = {
        "origin": origin,
        "selection": json.loads(os.environ["FOCURVE_SMOKE_SELECTION"]),
        "owner": os.environ["FOCURVE_SMOKE_OWNER"],
        "automatic": os.environ.get("FOCURVE_SMOKE_AUTOMATIC") == "1",
        "token": os.environ["FOCURVE_SMOKE_TOKEN"],
    }
    expected_hash = os.environ["FOCURVE_SMOKE_PAYLOAD"]
    enabled = os.environ["FOCURVE_SMOKE_ENABLED"] == "true"
    with tempfile.TemporaryDirectory(prefix="focurve-mysql-chromium-") as temp, sync_playwright() as playwright:
        root = Path(temp)
        extension = root / "extension"
        extension.mkdir()
        (extension / "manifest.json").write_text(json.dumps({
            "manifest_version": 3, "name": "FOCURVE grayscale integration test", "version": "1.0.0",
            "background": {"service_worker": "worker.js"},
            "permissions": ["storage"], "host_permissions": ["http://127.0.0.1/*"],
        }), encoding="utf-8")
        shutil.copyfile("../extension/background/member-a1-core.bundle.js", extension / "worker.bundle.js")
        (extension / "worker.js").write_text(
            "importScripts('worker.bundle.js'); chrome.runtime.onInstalled.addListener(()=>{});", encoding="utf-8")
        browser_path = os.environ.get("FOCURVE_AMVP_CHROMIUM_PATH")
        ctx = playwright.chromium.launch_persistent_context(
            str(root / "profile"), executable_path=browser_path, headless=True,
            args=[f"--disable-extensions-except={extension}", f"--load-extension={extension}"],
        )
        try:
            worker = next(iter(ctx.service_workers), None) or ctx.wait_for_event("serviceworker", timeout=15000)
            observed = worker.evaluate("""async ({origin,selection,owner,token,automatic}) => {
              const fence=Object.freeze({pending:false});
              const auth={
                status:async()=>({phase:'LINKED',account_only:true,server_url:origin,owner_user_id:owner,
                  executor_id:selection.executor_id}),
                browserRuntimePolicyCredentials:async()=>({owner_key:'MEMBER:'+owner,
                  executor_id:selection.executor_id,access_token:token})
              };
              const receive=createInstalledGrayscaleSync({auth,origin,selection:automatic?null:selection,
                automaticExecutor:automatic?selection.executor_id:undefined,ownerFence:()=>fence,
                observe:(_owner,pack)=>chrome.storage.session.set({observed:pack})});
              await receive();
              return (await chrome.storage.session.get('observed')).observed;
            }""", settings)
            assert observed["payload_sha256"] == expected_hash
            assert observed["focus_defaults"]["features"] == [
                {"feature_id": "YT-09", "enabled": enabled, "required": True},
            ]
        finally:
            ctx.close()


if __name__ == "__main__":
    run()
