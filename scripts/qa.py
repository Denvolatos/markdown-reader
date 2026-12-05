import json, sys, urllib.request
def call(payload):
    req = urllib.request.Request("http://localhost:1420/__dev_test", data=json.dumps(payload).encode(), headers={"Content-Type": "application/json"})
    return json.load(urllib.request.urlopen(req, timeout=10))
def mp(**cmd): return call({"action": "multipane_cmd", "cmd": cmd})
def ui(): return call({"action": "get_ui_state"})
def st(**patch): return call({"action": "update_settings", "settingsPatch": patch})
if __name__ == "__main__":
    print(json.dumps(call(json.loads(sys.argv[1])), ensure_ascii=False, indent=1)[:4000])
