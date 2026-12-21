"""生成软件内更新要读的清单 updates/<平台>.json。

用法（安装包先传到 GitHub 发布页，再运行）：
  Mac：    python3 scripts/make_update_json.py darwin-aarch64 <签名文件.sig> <发布页上的文件名> "更新说明"
  Windows：python -X utf8 scripts/make_update_json.py windows-x86_64 <签名文件.sig> <发布页上的文件名> "更新说明"

两个平台各用各的清单，可以先后发布，互不影响。清单推到 main 后，用户才会收到更新。
"""
import base64, datetime, json, pathlib, sys, urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
PLATFORMS = ("darwin-aarch64", "windows-x86_64")


def main() -> None:
    if len(sys.argv) != 5 or sys.argv[1] not in PLATFORMS:
        sys.exit(__doc__)
    platform, sig_path, asset, notes = sys.argv[1:]
    version = json.loads((ROOT / "src-tauri/tauri.conf.json").read_text(encoding="utf-8"))["version"]
    signature = pathlib.Path(sig_path).read_text(encoding="utf-8").strip()
    # 签名里写着它是给哪个版本签的，对不上说明拿错了文件
    if f"version:{version}" not in base64.b64decode(signature).decode("utf-8").split():
        sys.exit(f"签名文件不是 {version} 的，请重新打包")
    url = f"https://github.com/Denvolatos/markdown-reader/releases/download/v{version}/{asset}"
    with urllib.request.urlopen(urllib.request.Request(url, method="HEAD"), timeout=20) as res:
        print("发布页上的文件大小：", res.headers.get("Content-Length"))
    out = ROOT / "updates" / f"{platform}.json"
    out.parent.mkdir(exist_ok=True)
    now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    data = {"version": version, "notes": notes, "pub_date": now, "url": url, "signature": signature}
    out.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("已写好", out)


if __name__ == "__main__":
    main()
