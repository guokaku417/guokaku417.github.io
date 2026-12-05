/* ============================================================
   CodeLog · 玩偶 3D 开场动画（原地 360° 自转 + 常驻）
   ------------------------------------------------------------
   单条连续时间轴，三个阶段无缝衔接：
     1) 从页面左下角画面外飞入 —— 视角由「侧面」平滑转到「正面」；
     2) 在画面中央【原地】绕自身 Y 轴连续转满 360°（真正的 3D
        立体自转，位置不移动），依次呈现 正面→侧面→背面→侧面→正面；
     3) 减速滑向右下角停靠点并站定。
   不做公转、不画任何轨道/坐标轴/圈路线。
   动画结束后：只移除遮罩与装饰，3D 玩偶本体保留、可见、可拖动
   360° 查看；常驻层 fixed，滚动时稳定显示。
   ============================================================ */
(function () {
    'use strict';

    // ---------- 0. 资源路径与播放判定 ----------
    var script = document.currentScript;
    if (!script) {
        var all = document.getElementsByTagName('script');
        script = all[all.length - 1];
    }
    var base;
    try { base = new URL('.', script.src); } catch (e) { return; }
    var FRONT = new URL('../assets/mascot/front.webp', base).href;
    var FRONT_PNG = new URL('../assets/mascot/front.png', base).href;
    var MODEL = new URL('../assets/mascot/xiaoying.glb', base).href;
    var GLB_DATA = new URL('../assets/mascot/glb-data.js', base).href;   // file:// 兜底：内嵌 GLB
    var MODULE = new URL('../assets/mascot3d.bundle.js', base).href;     // IIFE 打包产物，file:// 可用

    var KEY = 'codelog-intro-played';
    var force = /[?&]intro=1/.test(location.search);
    var reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    var played = false, navType = 'navigate';
    try {
        played = sessionStorage.getItem(KEY) === '1';
        if (performance.getEntriesByType) {
            var nav = performance.getEntriesByType('navigation')[0];
            if (nav && nav.type) navType = nav.type;
        }
    } catch (e) { /* 隐私模式忽略 */ }

    var shouldPlay = !reduced && (force || !played || navType === 'reload');

    // 提前同步主题（与 main.js 一致，仅用于遮罩配色）
    try {
        var saved = localStorage.getItem('blog-theme') || 'dark';
        if (saved === 'light' || saved === 'dark') document.documentElement.setAttribute('data-theme', saved);
    } catch (e) { /* 忽略 */ }

    // ---------- 1. 几何参数（只算停靠点，不再有轨道半径） ----------
    var ASPECT = 690 / 1000;            // 2D 兜底立绘宽高比
    var T = { fly: 1250, spin: 3000, settle: 1050 };
    var TOTAL = T.fly + T.spin + T.settle;          // 5300ms
    var F = T.fly / TOTAL, L = (T.fly + T.spin) / TOTAL;

    // 单击表演：右下角 → 中央原地 360° 自转 → 回右下角
    var TS = { go: 850, spin: 2400, back: 850 };
    var TOTALS = TS.go + TS.spin + TS.back;         // 4100ms
    var FG = TS.go / TOTALS, LG = (TS.go + TS.spin) / TOTALS;
    var BASE_YAW = 360;                              // 与 finalPose().yaw 一致，表演在其上叠加一整圈

    function geometry() {
        var W = window.innerWidth, H = window.innerHeight;
        var mobile = W < 768;
        var bigH = Math.round(Math.min(mobile ? H * 0.42 : H * 0.56, mobile ? 300 : 460));
        var dockH = mobile ? 108 : 156;
        var dockW = dockH * ASPECT;
        var dockRight = mobile ? 14 : 26;
        var dockBottom = mobile ? 86 : 96;           // 避开右下角「回到顶部」按钮
        var dockX = (W - dockRight - dockW / 2) - W / 2;
        var dockY = (H - dockBottom - dockH / 2) - H / 2;
        return {
            W: W, H: H, mobile: mobile, bigH: bigH,
            dockH: dockH, dockW: dockW, dockRight: dockRight, dockBottom: dockBottom,
            dockX: dockX, dockY: dockY, dockScale: dockH / bigH
        };
    }
    var G = geometry();

    // ---------- 2. 样式（无任何轨道 / 坐标轴 / 圈路线） ----------
    var CSS = `
.cl-mascot{position:fixed;inset:0;z-index:998;pointer-events:none;overflow:hidden}
.cl-mascot__canvas{position:absolute;left:0;top:0;display:block;width:100%;height:100%;z-index:1}
.cl-mascot__poster{position:absolute;left:50%;top:50%;display:block;width:auto;height:var(--cl-big-h);max-width:none;object-fit:contain;z-index:2;transform-origin:50% 50%;will-change:transform,opacity;filter:drop-shadow(0 20px 30px rgba(24,32,90,.30)) drop-shadow(0 0 20px rgba(90,140,255,.24));transform:translate(-50%,-50%) translate(var(--cl-x,0px),var(--cl-y,0px)) rotate(var(--cl-tilt,0deg)) perspective(900px) rotateY(var(--cl-yaw,0deg)) scale(var(--cl-scale,1))}
.cl-mascot__hit{position:absolute;right:var(--cl-dock-right);bottom:var(--cl-dock-bottom);width:var(--cl-dock-w);height:var(--cl-dock-h);z-index:3;pointer-events:none;touch-action:none;cursor:grab;border-radius:20px}
.cl-mascot__hit:active{cursor:grabbing}
.cl-mascot__hint{position:absolute;right:var(--cl-dock-right);bottom:calc(var(--cl-dock-bottom) + var(--cl-dock-h) + 12px);z-index:3;pointer-events:none;white-space:nowrap;font:500 .68rem/1 'JetBrains Mono','Fira Code',monospace;letter-spacing:.5px;color:var(--accent,#6c63ff);background:var(--bg-card,#fff);border:1px solid var(--accent,#6c63ff);padding:7px 10px;border-radius:8px;opacity:0;transform:translateY(6px);transition:opacity .45s,transform .45s;box-shadow:0 6px 18px rgba(24,32,90,.12)}
.cl-mascot__hint.show{opacity:1;transform:translateY(0)}
.cl-intro{position:fixed;inset:0;z-index:2147483000;background:var(--bg-primary,#fff);overflow:hidden;pointer-events:none;isolation:isolate;will-change:opacity}
.cl-intro *{box-sizing:border-box}
.cl-intro__grid{position:absolute;inset:-20%;opacity:.9;background-image:linear-gradient(rgba(108,99,255,.09) 1px,transparent 1px),linear-gradient(90deg,rgba(108,99,255,.09) 1px,transparent 1px);background-size:46px 46px;-webkit-mask-image:radial-gradient(ellipse 62% 62% at 50% 50%,#000 0%,transparent 78%);mask-image:radial-gradient(ellipse 62% 62% at 50% 50%,#000 0%,transparent 78%)}
.cl-intro__glow{position:absolute;left:50%;top:50%;width:min(110vh,880px);height:min(110vh,880px);transform:translate(-50%,-50%);border-radius:50%;background:radial-gradient(circle,rgba(108,99,255,.16) 0%,rgba(72,104,224,.10) 38%,rgba(255,255,255,0) 68%);animation:cl-breathe 3.2s ease-in-out infinite}
@keyframes cl-breathe{0%,100%{opacity:.6;transform:translate(-50%,-50%) scale(.92)}50%{opacity:1;transform:translate(-50%,-50%) scale(1.08)}}
.cl-intro__spark{position:absolute;width:5px;height:5px;border-radius:50%;background:#b7ccff;box-shadow:0 0 12px 3px rgba(120,170,255,.7);opacity:0;animation:cl-twinkle 2.4s ease-in-out infinite}
@keyframes cl-twinkle{0%,100%{opacity:0;transform:scale(.4)}45%{opacity:.9;transform:scale(1.25)}72%{opacity:.15;transform:scale(.6)}}
.cl-intro__skip{position:absolute;right:24px;bottom:24px;pointer-events:auto;cursor:pointer;border:1px solid var(--border,#e8e8ec);background:var(--bg-card,#fff);color:var(--text-secondary,#4a4a6a);font:500 .8rem/1 'Inter',sans-serif;padding:10px 16px;border-radius:8px;opacity:0;transition:opacity .3s,color .2s,border-color .2s}
.cl-intro__skip.show{opacity:1}
.cl-intro__skip:hover{color:var(--accent,#6c63ff);border-color:var(--accent,#6c63ff)}
.cl-intro__bar{position:absolute;left:0;bottom:0;width:100%;height:3px;background:rgba(108,99,255,.10)}
.cl-intro__bar i{display:block;height:100%;width:0;background:linear-gradient(90deg,#6c63ff,#e040fb);box-shadow:0 0 10px rgba(108,99,255,.55)}
.cl-intro__bar i.go{animation:cl-bar var(--cl-dur,5.3s) linear forwards}
@keyframes cl-bar{to{width:100%}}
@media (max-width:768px){.cl-intro__skip{right:16px;bottom:16px}.cl-mascot__hint{display:none}}
`;
    var style = document.createElement('style');
    style.setAttribute('data-cl-intro', '');
    style.textContent = CSS;
    (document.head || document.documentElement).appendChild(style);

    // ---------- 3. 常驻容器（动画结束后也绝不移除） ----------
    var mascot = document.createElement('div');
    mascot.className = 'cl-mascot';
    mascot.setAttribute('aria-hidden', 'true');
    applyDockVars();

    var poster = document.createElement('img');
    poster.className = 'cl-mascot__poster';
    poster.alt = '';
    poster.decoding = 'async';
    poster.style.visibility = 'hidden';   // 3D 就绪前不显示任何扁平立绘
    mascot.appendChild(poster);

    var hit = document.createElement('div');
    hit.className = 'cl-mascot__hit';
    mascot.appendChild(hit);

    var hint = document.createElement('div');
    hint.className = 'cl-mascot__hint';
    hint.textContent = '拖动玩偶 · 360° 查看';
    mascot.appendChild(hint);

    document.documentElement.appendChild(mascot);

    function applyDockVars() {
        mascot.style.setProperty('--cl-big-h', G.bigH + 'px');
        mascot.style.setProperty('--cl-dock-right', G.dockRight + 'px');
        mascot.style.setProperty('--cl-dock-bottom', G.dockBottom + 'px');
        mascot.style.setProperty('--cl-dock-w', G.dockW + 'px');
        mascot.style.setProperty('--cl-dock-h', G.dockH + 'px');
    }

    // ---------- 4. 3D 渲染模块接入 ----------
    // 3D 是唯一正式呈现方式；2D 立绘只在 WebGL/模型彻底失败时兜底。
    // 无论 3D 何时就绪，都立刻接管，绝不留下扁平画面。
    var api3d = null, use3D = false, revealed = false, started = false, lastPose = null;
    var resolveReady;
    var readyPromise = new Promise(function (r) { resolveReady = r; });

    window.__clMascot3DReady = function (api) {
        api3d = api;
        use3D = true;
        poster.style.opacity = '0';
        poster.style.visibility = 'hidden';
        // 同步到当前姿态，避免默认姿态在页面中央闪一下
        api.setPose(lastPose || finalPose());
        if (revealed) api.setInteractive(true);
        resolveReady(true);
        maybeStart(true);
    };
    window.__clMascot3DFail = function () { resolveReady(false); maybeStart(false); };
    window.__clMascot3DConfig = {
        container: mascot, hit: hit, modelUrl: MODEL, glbDataUrl: GLB_DATA,
        yawOffset: 0, unitHeight: G.bigH,
        onTap: onMascotTap          // 3D 模块判定为「单击」时回调（拖拽不触发）
    };
    var mod = document.createElement('script');
    mod.src = MODULE;   // 普通脚本（非 module）：file:// 协议下也能加载
    (document.head || document.documentElement).appendChild(mod);

    // ---------- 5. 2D 立绘兜底（仅 3D 失败时才加载，不占用正常路径） ----------
    var preload = null, triedPng = false;
    var posterReady = new Promise(function (resolve) {
        poster.addEventListener('load', function () { resolve(true); });
        poster.addEventListener('error', function () {
            if (!triedPng) { triedPng = true; poster.src = FRONT_PNG; }
            else resolve(false);
        });
    });

    function ensurePoster() {
        if (preload) return;
        preload = document.createElement('link');
        preload.rel = 'preload'; preload.as = 'image'; preload.href = FRONT;
        (document.head || document.documentElement).appendChild(preload);
        poster.src = FRONT;
    }

    function timeout(ms) { return new Promise(function (r) { setTimeout(function () { r(false); }, ms); }); }

    // 3D 就绪即开演；最多等 6s，超时才用 2D 兜底（3D 后来就绪仍会无缝接管）
    setTimeout(function () { if (!started) maybeStart(false); }, 6000);

    function maybeStart(ok) {
        if (started) return;
        started = true;
        use3D = !!(ok && api3d);
        if (use3D) begin();
        else {
            ensurePoster();
            Promise.race([posterReady, timeout(1200)]).then(function () {
                poster.style.visibility = 'visible';
                begin();
            });
        }
    }

    // ---------- 6. 姿态：原地自转，不做公转 ----------
    function lerp(a, b, t) { return a + (b - a) * t; }
    function easeOut(u) { return 1 - Math.pow(1 - u, 3); }
    function easeInOutSine(u) { return -(Math.cos(Math.PI * u) - 1) / 2; }

    function poseAt(elapsed) {
        var t = Math.min(Math.max(elapsed, 0) / TOTAL, 1);
        var p = { x: 0, y: 0, scale: 1, tilt: 0, yaw: 0, opacity: 1 };
        var fromX = -0.62 * G.W, fromY = 0.62 * G.H;

        if (t < F) {
            // 飞入：左下角外侧 → 画面中央；视角 侧面(-58°) → 正面(0°)
            var u = t / F, e = easeOut(u);
            p.x = lerp(fromX, 0, e);
            p.y = lerp(fromY, 0, e);
            p.scale = lerp(0.30, 1, easeOut(Math.min(u * 1.12, 1)));
            p.tilt = lerp(-32, 0, easeOut(u));
            p.yaw = lerp(-58, 0, easeInOutSine(u));
            p.opacity = Math.min(1, u * 9);
        } else if (t < L) {
            // 原地 360° 立体自转：位置固定在画面中央，只有 yaw 连续变化
            var v = (t - F) / (L - F);
            p.x = 0;
            p.y = 0;
            p.scale = 1 + 0.018 * Math.sin(2 * Math.PI * v);   // 极轻微呼吸，不产生位移
            p.tilt = 0;
            p.yaw = 360 * easeInOutSine(v);                    // 正面→侧面→背面→侧面→正面
            p.opacity = 1;
        } else {
            // 减速停靠；yaw 保持 360°（≡正面，与自转终点完全一致）
            var w = (t - L) / (1 - L), e2 = easeOut(w);
            p.x = lerp(0, G.dockX, e2);
            p.y = lerp(0, G.dockY, e2);
            p.scale = lerp(1, G.dockScale, e2) * (1 + 0.10 * Math.sin(Math.PI * w));
            p.tilt = -3 * Math.sin(Math.PI * w);
            p.yaw = 360;
        }
        return p;
    }

    function finalPose() { return poseAt(TOTAL); }

    // ---------- 6.5 单击表演：中央原地 360° 自转后归位 ----------
    var showAnimating = false, showRaf = 0, showStartTs = 0;

    function showPoseAt(elapsed) {
        var t = Math.min(Math.max(elapsed, 0) / TOTALS, 1);
        var p = { x: G.dockX, y: G.dockY, scale: G.dockScale, tilt: 0, yaw: BASE_YAW, opacity: 1 };
        if (t < FG) {
            // 去程：右下角停靠点 → 画面中央
            var e = easeInOutSine(t / FG);
            p.x = lerp(G.dockX, 0, e);
            p.y = lerp(G.dockY, 0, e);
            p.scale = lerp(G.dockScale, 1, e);
        } else if (t < LG) {
            // 中央原地自转一整圈（位置固定，只有 yaw 连续变化）
            var v = (t - FG) / (LG - FG);
            p.x = 0; p.y = 0; p.scale = 1;
            p.yaw = BASE_YAW + 360 * easeInOutSine(v);
        } else {
            // 回程：中央 → 右下角，yaw 收到 720°≡0°，与停靠正面无缝
            var e2 = easeInOutSine((t - LG) / (1 - LG));
            p.x = lerp(0, G.dockX, e2);
            p.y = lerp(0, G.dockY, e2);
            p.scale = lerp(1, G.dockScale, e2);
            p.yaw = BASE_YAW + 360;
        }
        return p;
    }

    function onMascotTap() {
        if (!revealed || showAnimating) return;   // 入场未完 / 表演中：忽略本次单击
        showAnimating = true;
        if (api3d) api3d.setInteractive(false);   // 表演期间禁止拖拽
        hit.style.pointerEvents = 'none';
        hint.textContent = '表演时间 · 原地 360° 转圈';
        hint.classList.add('show');
        showStartTs = 0;
        showRaf = requestAnimationFrame(showTick);
    }

    function showTick(ts) {
        if (!showAnimating) return;
        if (!showStartTs) showStartTs = ts;
        var elapsed = Math.min(ts - showStartTs, TOTALS);
        applyPose(showPoseAt(elapsed));
        if (elapsed >= TOTALS) { endShow(); return; }
        showRaf = requestAnimationFrame(showTick);
    }

    function endShow() {
        showAnimating = false;
        cancelAnimationFrame(showRaf);
        applyPose(finalPose());                   // 归位（yaw 360°≡正面，与用户拖拽角叠加无跳变）
        if (api3d) api3d.setInteractive(true);    // 恢复拖拽
        hit.style.pointerEvents = 'auto';
        fallbackYaw = 0;                          // 2D 兜底：表演覆盖过的 yaw 一并归正
        hint.textContent = '拖动玩偶 · 360° 查看';
        setTimeout(function () { if (!showAnimating) hint.classList.remove('show'); }, 4000);
    }

    function applyPose(p) {
        lastPose = p;
        if (use3D && api3d) {
            poster.style.opacity = '0';
            poster.style.visibility = 'hidden';
            api3d.setPose(p);
        } else {
            poster.style.visibility = 'visible';
            poster.style.opacity = String(p.opacity);
            poster.style.setProperty('--cl-x', p.x.toFixed(1) + 'px');
            poster.style.setProperty('--cl-y', p.y.toFixed(1) + 'px');
            poster.style.setProperty('--cl-tilt', p.tilt.toFixed(2) + 'deg');
            poster.style.setProperty('--cl-yaw', p.yaw.toFixed(2) + 'deg');
            poster.style.setProperty('--cl-scale', p.scale.toFixed(4));
        }
    }

    // ---------- 7. 遮罩（只有背景氛围，没有任何圈路线） ----------
    var overlay = null, watchdog = null, raf = 0, startTs = 0;

    function buildOverlay() {
        var stars = [[12, 20], [22, 72], [78, 18], [88, 64], [34, 12], [66, 84], [8, 48], [92, 40], [58, 8], [44, 90]];
        var starHTML = stars.map(function (p, i) {
            return '<span class="cl-intro__spark" style="left:' + p[0] + '%;top:' + p[1] +
                '%;animation-delay:' + (i * 0.23).toFixed(2) + 's"></span>';
        }).join('');
        var el = document.createElement('div');
        el.className = 'cl-intro';
        el.setAttribute('aria-hidden', 'true');
        el.style.setProperty('--cl-dur', (TOTAL / 1000) + 's');
        el.innerHTML =
            '<div class="cl-intro__grid"></div>' +
            '<div class="cl-intro__glow"></div>' + starHTML +
            '<button class="cl-intro__skip" type="button">跳过动画 →</button>' +
            '<div class="cl-intro__bar"><i></i></div>';
        document.documentElement.appendChild(el);
        return el;
    }

    function drop(el) { if (el && el.parentNode) el.parentNode.removeChild(el); }

    // ---------- 8. 开始 ----------
    function begin() {
        if (use3D) { poster.style.opacity = '0'; poster.style.visibility = 'hidden'; }

        if (!shouldPlay) {
            // 不播动画：直接以停靠状态常驻，仍可 360° 拖动查看
            applyPose(finalPose());
            finish(true);
            return;
        }

        overlay = buildOverlay();
        mascot.style.zIndex = '2147483100';
        hit.style.pointerEvents = 'none';
        applyPose(poseAt(0));

        var bar = overlay.querySelector('.cl-intro__bar i');
        var skipBtn = overlay.querySelector('.cl-intro__skip');
        skipBtn.classList.add('show');
        bar.classList.add('go');

        setTimeout(function () {
            if (revealed) return;
            try {
                overlay.animate([{ opacity: 1 }, { opacity: 0 }],
                    { duration: 560, fill: 'forwards', easing: 'cubic-bezier(.4,0,.2,1)' });
            } catch (e) { /* 忽略 */ }
        }, TOTAL - 600);

        function onKey(e) { if (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter') finish(true); }
        function onClick() { finish(true); }
        window.addEventListener('keydown', onKey, true);
        document.addEventListener('click', onClick, true);
        skipBtn.addEventListener('click', function (e) { e.stopPropagation(); finish(true); });
        finish._off = function () {
            window.removeEventListener('keydown', onKey, true);
            document.removeEventListener('click', onClick, true);
        };

        watchdog = setTimeout(function () { finish(true); }, TOTAL + 2200);
        raf = requestAnimationFrame(tick);
    }

    function tick(ts) {
        if (revealed) return;
        if (!startTs) startTs = ts;
        var elapsed = Math.min(ts - startTs, TOTAL);
        applyPose(poseAt(elapsed));
        if (elapsed >= TOTAL) { finish(false); return; }
        raf = requestAnimationFrame(tick);
    }

    // ---------- 9. 结束：只移除遮罩，玩偶保留并常驻 ----------
    function finish(skipped) {
        if (revealed) return;
        revealed = true;
        clearTimeout(watchdog);
        cancelAnimationFrame(raf);
        if (finish._off) finish._off();

        if (api3d) use3D = true;   // 3D 若在动画途中才就绪，此刻接管
        applyPose(finalPose());

        if (api3d) api3d.setInteractive(true);
        hit.style.pointerEvents = 'auto';
        if (!use3D) bindFallbackDrag();

        drop(overlay);
        drop(preload);
        mascot.style.zIndex = '998';

        hint.classList.add('show');
        var hintTimer = setTimeout(function () { hint.classList.remove('show'); }, 7000);
        hit.addEventListener('pointerdown', function () {
            clearTimeout(hintTimer); hint.classList.remove('show');
        }, { once: true });

        try { sessionStorage.setItem(KEY, '1'); } catch (e) { /* 忽略 */ }
        window.addEventListener('resize', onResize, { passive: true });
    }

    // 2D 立绘兜底（WebGL 失败时）：同样区分单击/拖拽；单击也触发中央转圈表演
    var fallbackYaw = 0;
    function bindFallbackDrag() {
        var last = 0, down = 0, dragging = false, moved = false;
        hit.addEventListener('pointerdown', function (e) {
            dragging = true; moved = false;
            last = e.clientX; down = e.clientX;
            try { hit.setPointerCapture(e.pointerId); } catch (err) { }
        });
        hit.addEventListener('pointermove', function (e) {
            if (!dragging) return;
            if (!moved && Math.abs(e.clientX - down) < 7) return;
            moved = true;
            fallbackYaw += (e.clientX - last) * 0.6; last = e.clientX;
            poster.style.setProperty('--cl-yaw', fallbackYaw.toFixed(1) + 'deg');
        });
        function up() {
            if (!dragging) return;
            dragging = false;
            if (!moved) onMascotTap();
        }
        hit.addEventListener('pointerup', up);
        hit.addEventListener('pointercancel', up);
        hit.addEventListener('dblclick', function () {
            fallbackYaw = 0; poster.style.setProperty('--cl-yaw', '0deg');
        });
    }

    function onResize() {
        G = geometry();
        applyDockVars();
        window.__clMascot3DConfig.unitHeight = G.bigH;
        if (api3d) api3d.resize(window.innerWidth, window.innerHeight);
        // 表演进行中由 rAF 逐帧用实时 G 计算，不打断、不重置
        if (revealed && !showAnimating) applyPose(finalPose());   // 停靠点随窗口变化重新计算
    }
})();
