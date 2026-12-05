/* ============================================================
   CodeLog · 玩偶 3D 渲染模块（ES Module，本地 three.js，无外网依赖）
   ------------------------------------------------------------
   由 js/intro.js 动态注入。通过 window.__clMascot3DReady / Fail
   把渲染 API 交回编排层。

   立体感要点：
     · 透视相机（PerspectiveCamera）+ 轻微俯角，物体有真实纵深，
       自转时近大远小、头肩与鞋子的厚度可见；
     · 低环境光 + 明确的主光/补光/蓝紫轮廓光，光源固定在世界空间，
       模型绕 Y 轴自转时表面明暗连续变化，而不是一张平贴图在转；
     · 脚下独立柔光阴影（不随模型自转），强化「站在地面」的体积感。
   姿态字段：x / y（相对视口中心的像素）、scale、tilt、yaw、opacity。
   仅在姿态变化时渲染，不常驻占用 WebGL。
   ============================================================ */
import * as THREE from '../assets/vendor/three.module.min.js';
import { GLTFLoader } from '../assets/vendor/GLTFLoader.js';

(function () {
    'use strict';

    var cfg = window.__clMascot3DConfig || {};
    var ready = window.__clMascot3DReady || function () { };
    var fail = window.__clMascot3DFail || function () { };
    var container = cfg.container;
    var hit = cfg.hit || null;
    var MODEL_URL = cfg.modelUrl;

    if (!container || !MODEL_URL) { fail(new Error('missing config')); return; }

    var renderer, scene, camera, pivot, wrap, model = null, shadow = null;
    var W = 0, H = 0, D = 1600;
    var yawOffset = 0;
    var disposed = false;

    var state = {
        x: 0, y: 0, scale: 1, tilt: 0, yaw: 0, opacity: 1,
        interactive: false, dragging: false, dragYaw: 0
    };

    // ---------- 渲染器 ----------
    try {
        renderer = new THREE.WebGLRenderer({
            alpha: true, antialias: true, premultipliedAlpha: false,
            powerPreference: 'high-performance'
        });
    } catch (e) { fail(e); return; }

    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.domElement.className = 'cl-mascot__canvas';
    renderer.domElement.setAttribute('aria-hidden', 'true');
    container.appendChild(renderer.domElement);

    scene = new THREE.Scene();

    // 透视相机：fov 32°，距离 D 由视口高度反推，使 z=0 平面上
    // 1 世界单位 ≈ 1 像素；相机略高于原点并俯视，产生真实纵深感。
    camera = new THREE.PerspectiveCamera(32, 1, 1, 8000);

    // ---------- 灯光：固定世界空间，自转时明暗随法向连续变化 ----------
    scene.add(new THREE.AmbientLight(0xffffff, 0.52));
    scene.add(new THREE.HemisphereLight(0xffffff, 0x46518f, 0.55));
    var key = new THREE.DirectionalLight(0xffffff, 1.50);
    key.position.set(2.4, 3.8, 5.4); scene.add(key);
    var fill = new THREE.DirectionalLight(0xcfe0ff, 0.55);
    fill.position.set(-4.6, 1.0, 3.0); scene.add(fill);
    var rim = new THREE.DirectionalLight(0x84b4ff, 1.55);
    rim.position.set(-2.6, 2.4, -5.2); scene.add(rim);
    var warm = new THREE.DirectionalLight(0xffc78f, 0.40);
    warm.position.set(3.4, -1.4, 2.2); scene.add(warm);

    // ---------- 脚下柔光阴影（不随模型自转） ----------
    function makeShadowTexture() {
        var c = document.createElement('canvas');
        c.width = c.height = 128;
        var g = c.getContext('2d');
        var grd = g.createRadialGradient(64, 64, 3, 64, 64, 62);
        grd.addColorStop(0, 'rgba(28,40,108,0.55)');
        grd.addColorStop(0.45, 'rgba(42,58,142,0.22)');
        grd.addColorStop(1, 'rgba(42,58,142,0)');
        g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
        var tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        return tex;
    }
    var shadowMat = new THREE.MeshBasicMaterial({
        map: makeShadowTexture(), transparent: true, opacity: 0.30,
        depthWrite: false, depthTest: false
    });
    shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), shadowMat);
    shadow.rotation.x = -Math.PI / 2;
    shadow.renderOrder = -1;
    scene.add(shadow);

    pivot = new THREE.Group();
    pivot.rotation.order = 'ZYX';   // 屏幕内倾角最后施加，避免绕 Y 后倾角轴漂移
    scene.add(pivot);

    // ---------- 渲染（只在姿态变化时调用） ----------
    function render() {
        if (disposed || !model) return;
        var yaw = state.yaw + state.dragYaw + yawOffset;
        window.__clMascot3DPose = {
            yaw: Math.round(yaw * 10) / 10, x: Math.round(state.x), y: Math.round(state.y),
            scale: Math.round(state.scale * 1000) / 1000, tilt: Math.round(state.tilt * 10) / 10,
            drag: Math.round(state.dragYaw * 10) / 10, interactive: state.interactive
        };

        var ps = state.scale * (cfg.unitHeight || 460);

        pivot.rotation.set(0, THREE.MathUtils.degToRad(yaw), THREE.MathUtils.degToRad(state.tilt));
        pivot.position.set(state.x, -state.y, 0);
        pivot.scale.setScalar(ps);

        // 阴影跟随位置，但始终保持水平，不随 yaw 转动
        shadow.position.set(state.x, -state.y - ps * 0.49, -ps * 0.06);
        shadow.scale.set(ps * 1.55, ps * 0.68, 1);
        shadowMat.opacity = 0.30 * state.opacity;
        shadow.visible = state.opacity > 0.001;

        renderer.domElement.style.opacity = state.opacity;
        scene.visible = state.opacity > 0.001;
        renderer.render(scene, camera);
    }

    function resize(w, h) {
        W = w; H = h;
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
        renderer.setSize(W, H, false);
        camera.aspect = W / H;
        D = (H / 2) / Math.tan(THREE.MathUtils.degToRad(32 / 2));
        camera.position.set(0, D * 0.10, D * 0.995);   // ≈5.7° 俯角
        camera.lookAt(0, 0, 0);
        camera.updateProjectionMatrix();
        render();
    }
    resize(window.innerWidth, window.innerHeight);

    // ---------- 模型加载与归一化 ----------
    // http(s) 下直接 fetch GLB；file:// 下 fetch 会被 CORS 阻止，
    // 自动降级为动态加载内嵌的 base64 GLB 数据（glb-data.js）后 parse。
    function loadScript(src) {
        return new Promise(function (res, rej) {
            var s = document.createElement('script');
            s.src = src;
            s.onload = function () { res(); };
            s.onerror = function () { rej(new Error('glb-data load failed')); };
            (document.head || document.documentElement).appendChild(s);
        });
    }

    function fetchGLB(url) {
        return fetch(url).then(function (r) {
            if (!r.ok) throw new Error('glb http ' + r.status);
            return r.arrayBuffer();
        });
    }

    function embeddedGLB() {
        return loadScript(cfg.glbDataUrl).then(function () {
            var b64 = window.__CL_GLB_B64;
            if (!b64) throw new Error('no embedded glb data');
            var bin = atob(b64);
            var bytes = new Uint8Array(bin.length);
            for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            return bytes.buffer;
        });
    }

    function onParsed(gltf) {
        if (disposed) return;
        model = gltf.scene;

            // 移到原点、归一化成 1 个世界单位高；
            // 实际像素高度 = state.scale × cfg.unitHeight
            var box = new THREE.Box3().setFromObject(model);
            var size = box.getSize(new THREE.Vector3());
            var center = box.getCenter(new THREE.Vector3());
            var unit = 1 / Math.max(size.y, 0.0001);

            wrap = new THREE.Group();
            wrap.add(model);
            wrap.scale.setScalar(unit);
            wrap.position.copy(center).multiplyScalar(-unit);
            pivot.add(wrap);

            // 让贴图色彩更接近原图，避免金属高光把橙色/白色洗平
            model.traverse(function (o) {
                if (!o.isMesh) return;
                var mats = Array.isArray(o.material) ? o.material : [o.material];
                mats.forEach(function (m) {
                    if (!m) return;
                    if ('metalness' in m) m.metalness = 0.05;
                    if ('roughness' in m) m.roughness = 0.84;
                    if (m.map) m.map.colorSpace = THREE.SRGBColorSpace;
                    m.needsUpdate = true;
                });
            });

        window.__clMascot3DLoaded = true;
        var api = makeApi();
        window.__clMascot3DApi = api;
        render();
        ready(api);
    }

    // file:// 下直接走内嵌数据，避免无意义的 CORS 报错；http(s) 下先 fetch GLB
    var isFile = /^file:/.test(location.protocol || '');
    (isFile ? embeddedGLB() : fetchGLB(MODEL_URL).catch(function () { return embeddedGLB(); }))
        .then(function (buf) {
            var loader = new GLTFLoader();
            loader.parse(buf, '', onParsed, function (err) { fail(err); });
        }, function (err) { fail(err); });

    // ---------- 交互：拖动 360° 查看，单击/拖拽严格区分 ----------
    // 按下后移动未超过 DRAG_THRESHOLD 的抬起视为「单击」（回调 onTap，且
    // dragYaw 全程不更新，玩偶纹丝不动）；超过阈值才进入拖拽并累计 dragYaw。
    var DRAG_THRESHOLD = 7;
    var lastX = 0, downX = 0, downY = 0, moved = false;
    function bind(el) {
        if (!el) return;
        el.addEventListener('pointerdown', function (e) {
            state.dragging = true;
            moved = false;
            lastX = e.clientX;
            downX = e.clientX; downY = e.clientY;
            try { el.setPointerCapture(e.pointerId); } catch (err) { }
            e.preventDefault();
        });
        el.addEventListener('pointermove', function (e) {
            if (!state.dragging) return;
            if (!moved &&
                Math.abs(e.clientX - downX) < DRAG_THRESHOLD &&
                Math.abs(e.clientY - downY) < DRAG_THRESHOLD) return;
            moved = true;   // 一旦判定为拖拽，本次按下不再可能触发单击
            state.dragYaw += (e.clientX - lastX) * 0.72;
            lastX = e.clientX;
            render();
            e.preventDefault();
        });
        function release() {
            if (!state.dragging) return;
            state.dragging = false;
            if (!moved && typeof cfg.onTap === 'function') {
                try { cfg.onTap(); } catch (err) { /* 忽略 */ }
            }
        }
        el.addEventListener('pointerup', release);
        el.addEventListener('pointercancel', release);
        el.addEventListener('dblclick', function () {
            state.dragYaw = 0; render();       // 双击回到正面
        });
    }
    bind(hit);

    function makeApi() {
        return {
            is3D: true,
            setPose: function (p) {
                for (var k in p) {
                    if (Object.prototype.hasOwnProperty.call(state, k) && k !== 'dragYaw') state[k] = p[k];
                }
                render();
            },
            setInteractive: function (v) {
                state.interactive = !!v;
                if (hit) hit.style.pointerEvents = v ? 'auto' : 'none';
                render();
            },
            setYawOffset: function (deg) { yawOffset = deg || 0; render(); },
            resize: resize,
            resetView: function () { state.dragYaw = 0; render(); },
            destroy: function () {
                disposed = true;
                try { renderer.dispose(); } catch (e) { }
                if (renderer.domElement.parentNode) renderer.domElement.parentNode.removeChild(renderer.domElement);
            }
        };
    }

    window.addEventListener('resize', function () { resize(window.innerWidth, window.innerHeight); }, { passive: true });
})();
