"""阅读器回归测试。

用法：先备份并挪开设置文件（Mac：~/Library/Application Support/com.denvolatos.markdown-reader/settings.json；Windows：%APPDATA%/com.denvolatos.markdown-reader/settings.json），
再 `npm run tauri dev`，等窗口出来后运行 `python3 scripts/regress.py`（Windows：`python -X utf8 scripts/regress.py`）。测完把 settings.json 放回去。
会临时改动 测试笔记/编辑模式测试.md，结束时自动还原。
"""
import qa, time
import os
T=os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "测试笔记")
F=T+"/编辑模式测试.md"
fails=[]
def rec(n, ok, note=""):
    print(n, "✅" if ok else "❌", note)
    if not ok: fails.append(n)
def es(d,i=0): return d["editStates"][i]
def names(d): return [p["name"] for p in d["panes"]]
orig=open(F).read()
try:
    qa.st(wikiClickMode="current_pane", autoSave=False, autoRefresh=True, sidebarFilterSupported=True)
    d=qa.mp(op="open_files_in_panes", items=[{"filename":f,"mode":"preview"} for f in ["渲染测试.md","纯文本示例.txt","plot_bode.py","讲义示例.pdf"]])["data"]
    fs=d["formatStates"]; rec("10 各类文件", [f["fileType"] for f in fs]==["md","txt","code","pdf"] and fs[2]["hljsCount"]>0)
    d=qa.mp(op="open_files_in_panes", items=[{"filename":"sample.png","mode":"preview"},{"filename":"网页沙盒测试.html","mode":"preview"}])["data"]
    fs=d["formatStates"]; rec("10 图片/网页", fs[0]["imgNaturalWidth"]>0 and fs[1]["htmlSandboxAttr"] is not None)
    rec("28 布局", all(qa.mp(op="set_layout", layout=l)["data"]["layout"]==l for l in ["col","grid","row"]))
    qa.mp(op="open_files_in_panes", items=[{"filename":"渲染测试.md","mode":"preview"},{"filename":"关联笔记.md","mode":"preview"}])
    n1=len(qa.mp(op="add_empty_pane")["data"]["panes"]); n2=len(qa.mp(op="close_pane_at", index=1)["data"]["panes"]); d=qa.mp(op="reopen_closed")["data"]
    rec("27 新开/关闭/重开", (n1,n2,len(d["panes"]))==(3,2,3) and "关联笔记.md" in names(d))
    qa.mp(op="open_files_in_panes", items=[{"filename":f,"mode":"preview"} for f in ["渲染测试.md","关联笔记.md","双链入口.md"]])
    d=qa.mp(op="simulate_pane_drag", fromIndex=0, toIndex=2)["data"]; rec("29 拖栏换序", names(d)[0]!="渲染测试.md")
    a0=d["activeId"]; a1=qa.mp(op="dispatch_action", menuAction="go:nextpane")["data"]["activeId"]; a2=qa.mp(op="dispatch_action", menuAction="go:prevpane")["data"]["activeId"]
    rec("32 切换栏", a1!=a0 and a2==a0)
    f0=qa.ui()["data"]["fontSize"]; qa.mp(op="dispatch_action", menuAction="view:zoom_in"); f1=qa.ui()["data"]["fontSize"]
    qa.mp(op="dispatch_action", menuAction="view:zoom_reset"); f3=qa.ui()["data"]["fontSize"]
    rec("39 字号", f1==f0+1 and f3==f0)
    ok=True
    for m in ["dark","eye","light"]:
        qa.mp(op="dispatch_action", menuAction=f"theme:{m}"); ok&=qa.ui()["data"]["resolvedTheme"]==m
    rec("37 主题", ok)
    qa.mp(op="open_files_in_panes", items=[{"filename":"双链入口.md","mode":"preview"}])
    sb=qa.mp(op="open_folder", path=T)["data"]["sidebarState"]; rec("4 打开文件夹", sb["folderRootPath"].replace("\\","/")==T.replace("\\","/") and len(sb["files"])>0)
    p1=names(qa.mp(op="click_sidebar_file", filename="关联笔记.md")["data"]); p2=names(qa.mp(op="click_sidebar_file", filename="渲染测试.md", metaKey=True)["data"])
    rec("5 侧边栏单击/⌘单击", p1==["关联笔记.md"] and len(p2)==2)
    s1=len(sb["files"]); qa.st(sidebarFilterSupported=False); s2=len(qa.mp(op="open_folder", path=T)["data"]["sidebarState"]["files"]); qa.st(sidebarFilterSupported=True)
    rec("6 只显示能打开的文件", s2==s1+1)  # 测试笔记里有一个不支持的 不支持的格式.xyz
    qa.mp(op="open_files_in_panes", items=[{"filename":"双链入口.md","mode":"preview"}])
    a=names(qa.mp(op="click_wiki_link", paneIndex=0, target="子课程/跨目录目标")["data"])
    b=names(qa.mp(op="dispatch_action", menuAction="go:back")["data"]); c=names(qa.mp(op="dispatch_action", menuAction="go:forward")["data"])
    rec("13 双链", a==["跨目录目标.md"]); rec("33 前进/返回", b==["双链入口.md"] and c==["跨目录目标.md"])
    qa.mp(op="open_files_in_panes", items=[{"filename":"双链入口.md","mode":"preview"}])
    rec("13 ⌘点双链新栏", len(qa.mp(op="click_wiki_link", paneIndex=0, target="跨目录目标", metaKey=True)["data"]["panes"])==2)
    d=qa.mp(op="open_files_in_panes", items=[{"filename":"渲染测试.md","mode":"preview"}])["data"]
    pr=d["rects"][0]; d=qa.mp(op="simulate_native_drop", paths=[T+"/关联笔记.md"], position={"x":pr["left"]+pr["width"]*0.9,"y":pr["top"]+pr["height"]/2})["data"]
    rec("3 拖文件进来", "关联笔记.md" in names(d))
    d=qa.mp(op="simulate_pane_detach", index=1)["data"]; rec("30 拆窗口", names(d)==["渲染测试.md"]); time.sleep(1.2); qa.mp(op="close_detached_windows")
    qa.mp(op="open_files_in_panes", items=[{"filename":"讲义示例.pdf","mode":"preview"}]); time.sleep(1)
    f1=qa.mp(op="pdf_action", index=0, kind="next_page")["data"]["formatStates"][0]; f2=qa.mp(op="pdf_action", index=0, kind="zoom_in")["data"]["formatStates"][0]
    qa.mp(op="pdf_action", index=0, kind="search", query="Quaternion"); time.sleep(0.5); f3=qa.mp(op="noop")["data"]["formatStates"][0]
    rec("48 PDF", f1["pdfCurrentPage"]==2 and f2["pdfZoom"]>1 and f3["pdfMatches"]==1)
    # 编辑
    qa.mp(op="open_files_in_panes", items=[{"filename":"编辑模式测试.md","mode":"preview"}])
    e=es(qa.mp(op="dispatch_action", menuAction="edit:toggle")["data"]); ok1=e["mode"]=="edit"
    qa.mp(op="set_editor_draft", index=0, content=orig+"\n保存测试行\n"); qa.mp(op="click_edit_action", index=0, kind="save"); time.sleep(0.3)
    ok2=open(F).read()==orig+"\n保存测试行\n"
    qa.mp(op="set_editor_draft", index=0, content="放弃"); qa.mp(op="click_edit_action", index=0, kind="discard")
    rec("22 编辑/保存/放弃", ok1 and ok2 and open(F).read()==orig+"\n保存测试行\n")
    open(F,"w").write(orig); time.sleep(1.2)
    qa.mp(op="open_files_in_panes", items=[{"filename":"编辑模式测试.md","mode":"preview"}]); qa.mp(op="dispatch_action", menuAction="edit:toggle")
    qa.mp(op="set_editor_draft", index=0, content=orig+"x"); m=qa.mp(op="close_pane_at", index=0)["data"]["unsavedModal"]
    d2=qa.mp(op="click_edit_action", index=0, kind="modal_cancel")["data"]
    rec("23 未保存询问", m["visible"] and len(d2["panes"])==1 and es(d2)["isDirty"]); qa.mp(op="click_edit_action", index=0, kind="discard")
    qa.mp(op="open_files_in_panes", items=[{"filename":"编辑模式测试.md","mode":"preview"}]); qa.mp(op="dispatch_action", menuAction="edit:toggle")
    qa.mp(op="set_editor_draft", index=0, content=orig+"我的修改\n"); open(F,"w").write(orig+"外部修改\n"); time.sleep(2)
    c=es(qa.mp(op="noop")["data"])["hasConflictBar"]; qa.mp(op="click_edit_action", index=0, kind="keep_mine"); qa.mp(op="click_edit_action", index=0, kind="save"); time.sleep(0.3)
    rec("24 冲突-保留我的", c and open(F).read()==orig+"我的修改\n")
    qa.mp(op="open_files_in_panes", items=[{"filename":"编辑模式测试.md","mode":"preview"}]); qa.mp(op="dispatch_action", menuAction="edit:toggle")
    qa.mp(op="set_editor_draft", index=0, content="草稿"); open(F,"w").write(orig+"外部B\n"); time.sleep(2)
    e=es(qa.mp(op="click_edit_action", index=0, kind="use_external")["data"]); rec("24 冲突-用外部", (e["textareaValue"] or e["docContent"])==orig+"外部B\n")
    qa.mp(op="click_edit_action", index=0, kind="discard"); open(F,"w").write(orig); time.sleep(1.2)
    qa.st(autoSave=True); qa.mp(op="open_files_in_panes", items=[{"filename":"编辑模式测试.md","mode":"preview"}]); qa.mp(op="dispatch_action", menuAction="edit:toggle")
    qa.mp(op="set_editor_draft", index=0, content=orig+"自动保存\n"); a0=open(F).read()==orig; time.sleep(2.5)
    rec("26 自动保存", a0 and open(F).read()==orig+"自动保存\n"); qa.st(autoSave=False); qa.mp(op="click_edit_action", index=0, kind="discard")
    open(F,"w").write(orig); time.sleep(1.2)
    qa.mp(op="open_files_in_panes", items=[{"filename":"编辑模式测试.md","mode":"preview"}]); open(F,"w").write(orig+"刷新A\n"); time.sleep(2)
    r1=es(qa.mp(op="noop")["data"])["docContent"].replace("\r\n","\n")==orig+"刷新A\n"; qa.st(autoRefresh=False); open(F,"w").write(orig+"刷新B\n"); time.sleep(2)
    r2=es(qa.mp(op="noop")["data"])["docContent"].replace("\r\n","\n")==orig+"刷新A\n"; qa.st(autoRefresh=True)
    rec("20 自动刷新", r1 and r2)
    # 脚注：点上标跳到文末，点 ↩ 跳回来
    qa.mp(op="open_files_in_panes", items=[{"filename":"第二批功能测试.md","mode":"preview"}])
    c1=qa.mp(op="click_in_pane", index=0, selector="sup.footnote-ref a")["data"]["clickResult"]
    c2=qa.mp(op="click_in_pane", index=0, selector="a.footnote-backref")["data"]["clickResult"]
    rec("脚注跳转", c1["afterTop"]>c1["beforeTop"]+500 and c2["afterTop"]<c1["afterTop"]-500, f"{c1['beforeTop']}→{c1['afterTop']}→{c2['afterTop']}")

    # 拖文件三分区：一栏左（上）1/4 在前面新开、中间在这一栏打开、右（下）1/4 在后面新开
    for lay in ["row","col"]:
        qa.mp(op="set_layout", layout=lay)
        d=qa.mp(op="open_files_in_panes", items=[{"filename":f,"mode":"preview"} for f in ["渲染测试.md","关联笔记.md"]])["data"]
        r=d["rects"][1]
        k=1 if d["isMacOs"] else d["dpr"]  # Windows 的拖放坐标是物理像素
        def at(frac):
            if lay=="col": return {"x": k*(r["left"]+r["width"]//2), "y": k*(r["top"]+int(r["height"]*frac))}
            return {"x": k*(r["left"]+int(r["width"]*frac)), "y": k*(r["top"]+r["height"]//2)}
        zones=[qa.mp(op="simulate_native_drop", paths=[], position=at(f))["data"]["resolvedTarget"]["zone"] for f in (0.1,0.5,0.9)]
        qa.mp(op="simulate_native_drop", paths=[os.path.join(T,"双链入口.md")], position=at(0.1)); time.sleep(0.3)
        n=names(qa.mp(op="set_layout", layout=lay)["data"])
        rec(f"拖文件三分区（{lay}）", zones==["before","here","new"] and n==["渲染测试.md","双链入口.md","关联笔记.md"], f"{zones} {n}")

    # 四宫格里关掉一栏，挪了位置的栏不跳回开头
    qa.mp(op="set_layout", layout="grid")
    qa.mp(op="open_files_in_panes", items=[{"filename":f,"mode":"preview"} for f in ["纯文本示例.txt","第三批功能测试.md","渲染测试.md"]]); time.sleep(0.6)
    qa.mp(op="scroll_pane_to", index=2, top=300); time.sleep(0.3)
    qa.mp(op="close_pane_at", index=0); time.sleep(0.6)
    fs=qa.mp(op="set_layout", layout="grid")["data"]["formatStates"]
    rec("四宫格挪位不跳回开头", fs[1]["scrollTop"]>100, f"scrollTop={fs[1]['scrollTop']}")
    qa.mp(op="set_layout", layout="row")
finally:
    open(F,"w").write(orig)
print("\n结果：", "全部通过" if not fails else f"{len(fails)} 项失败：{fails}")
