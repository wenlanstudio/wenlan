/**
 * pyecharts 显示 shim——两个 python harness（一次性/会话）共用的引导片段。
 *
 * 讲义里的 pyecharts 块以 render()/render_notebook() 收尾（Jupyter 习惯），沙箱里既没有
 * 浏览器也没有 notebook，图表产物无处可去。本片段在块代码真正 `import pyecharts` 的那一刻
 * （import 钩子）给 Base 打补丁：实例登记、拦截两个 render 方法，把 ECharts option JSON
 * 交给宿主显示（文览底部面板 / 放映浮层用真 echarts 挂活实例）。没用到 pyecharts 的块
 * （matplotlib 各章）零开销、零行为变化。
 *
 * 产物经 RESULT/payload 的 `echarts` 键随既有契约外送：每项 { w, h, option }，w/h 是
 * InitOpts 画布尺寸（pyecharts 不把它放进 option，单独携带保显示保真），option 是
 * dump_options() 的 JSON 串（自带 JsCode/日期序列化，结构化克隆安全——纯文本无函数值）。
 *
 * 收集规则：显式 render 恒显示并打已显示标记；块尾清扫只补发「有数据但从未显示」的存活
 * 实例（对应 matplotlib 收尾收图的语义）；失败（如 Timeline 的复合 option）静默跳过不伤块。
 */
const PYECHARTS_SHIM = String.raw`
# ---- pyecharts shim（文览）：块代码 import pyecharts 时才安装，未用零成本 ----
_WN_PYEC = {"hook": None, "patched": False, "live": [], "out": []}


def _wn_pyec_emit(chart):
    """Serialize one chart into a display payload; None on any failure."""
    try:
        s = chart.dump_options()
        json.loads(s)
    except Exception:
        try:
            s = json.dumps(chart.get_options(), ensure_ascii=False, default=str)
            json.loads(s)
        except Exception:
            return None
    if len(s) > 400000:
        return None
    return {
        "w": str(getattr(chart, "width", "") or ""),
        "h": str(getattr(chart, "height", "") or ""),
        "option": s,
    }


def _wn_pyec_patch(base_module):
    """Patch pyecharts Base once: register instances, intercept render/render_notebook."""
    Base = getattr(base_module, "Base", None)
    if Base is None or getattr(Base, "_wn_shim", False):
        _WN_PYEC["patched"] = True
        return
    Base._wn_shim = True
    import weakref
    orig_init = Base.__init__

    def _wn_init(self, *args, **kwargs):
        orig_init(self, *args, **kwargs)
        try:
            _WN_PYEC["live"].append(weakref.ref(self))
        except Exception:
            pass

    Base.__init__ = _wn_init

    def _make(name):
        orig = getattr(Base, name, None)
        if orig is None:
            return None

        def _wn_render(self, *args, **kwargs):
            try:
                has_data = bool(self.options.get("series"))
                payload = _wn_pyec_emit(self) if has_data else None
            except Exception:
                payload = None
            if payload is not None:
                self._wn_emitted = True
                _WN_PYEC["out"].append(payload)
            if name == "render_notebook":
                return None
            if name == "render":
                if args:
                    return args[0]
                return kwargs.get("path", "render.html")
            return orig(self, *args, **kwargs)

        return _wn_render

    for _name in ("render", "render_notebook"):
        _patched = _make(_name)
        if _patched is not None:
            setattr(Base, _name, _patched)
    _WN_PYEC["patched"] = True


class _WnPyecFinder:
    """Import hook: the moment pyecharts.charts.base lands, patch its Base."""

    def find_spec(self, fullname, path=None, target=None):
        if fullname != "pyecharts.charts.base":
            return None
        found = None
        for finder in sys.meta_path:
            if finder is self:
                continue
            try:
                found = finder.find_spec(fullname, path, target)
            except Exception:
                found = None
            if found is not None:
                break
        if found is None or getattr(found, "loader", None) is None:
            return None
        orig_loader = found.loader

        class _WnLoader:
            def create_module(self, spec):
                return orig_loader.create_module(spec)

            def exec_module(self, module):
                orig_loader.exec_module(module)
                try:
                    _wn_pyec_patch(module)
                except Exception:
                    pass

            def __getattr__(self, name):
                return getattr(orig_loader, name)

        found.loader = _WnLoader()
        return found


if _WN_PYEC["hook"] is None:
    _WN_PYEC["hook"] = _WnPyecFinder()
    sys.meta_path.insert(0, _WN_PYEC["hook"])


def _wn_pyec_collect(limit=8, trailing=None):
    """End-of-block sweep: emit live charts that have data but never displayed. A trailing
    chart expression re-displays even an already-shown instance (Jupyter shows it too)."""
    out = _WN_PYEC["out"]
    if not _WN_PYEC["patched"]:
        del out[:]
        return out
    seen = set()
    kept = []
    for ref in _WN_PYEC["live"]:
        chart = ref()
        if chart is None:
            continue
        kept.append(ref)
        if getattr(chart, "_wn_emitted", False):
            continue
        try:
            if not chart.options.get("series"):
                continue
            payload = _wn_pyec_emit(chart)
        except Exception:
            continue
        if payload is not None:
            chart._wn_emitted = True
            seen.add(id(chart))
            if len(out) < limit:
                out.append(payload)
    _WN_PYEC["live"] = kept
    try:
        if trailing is not None and getattr(type(trailing), "_wn_shim", False):
            payload = _wn_pyec_emit(trailing)
            if payload is not None and id(trailing) not in seen:
                out.append(payload)
    except Exception:
        pass
    return out
`

module.exports = { PYECHARTS_SHIM }
