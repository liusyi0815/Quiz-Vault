import * as THREE from "three";
import gsap from "gsap";
import { Planet } from "../objects/Planet";
import { Character } from "../objects/Character";
import { slidePlanets } from "../animations/PlanetSlide";
import { fitExamCamera, flyToPlanet, placeCornerPlanet } from "../animations/CameraFly";
import { createFlag, createBook, createPencil } from "../objects/ExamObjects";
import { api } from "../api";
import { ExamFlow } from "../ui/ExamFlow";
import { JoinModal } from "../ui/JoinModal";
import { ProfileModal } from "../ui/ProfileModal";
import { SceneNav } from "../ui/SceneNav";
import { toast } from "../ui/dom";

export class MainScene {
    constructor(scene, camera) {
        this.scene = scene;
        this.camera = camera;
        this.planets = [];
        this.currentIndex = 0;
        this.raycaster = new THREE.Raycaster();
        this.mouse = new THREE.Vector2();
        this.isAnimating = false;
    }

    /** 建立場景與固定的 UI。課程（星球）要等登入後由 start() 載入。 */
    init() {
        if (!this.starField) {   // 登入前 main.js 已先建立燈光與星空
            this.createLights();
            this.createStars();
        }
        this.createOrbits();
        this.createJoinPlanet();
        this.createCharacter();
        this.createHoverTooltipDOM();

        this.joinModal = new JoinModal({
            getJoinedIds: () => new Set(this.planets.map((p) => p.mesh.userData.course.course_id)),
            onJoined: (course) => this.addCoursePlanet(course),
            onUnenrolled: (courseId) => this.removeCoursePlanet(courseId),
        });
        this.profileModal = new ProfileModal({
            getCourses: () => this.planets.map((p) => p.name),
        });
        this.examFlow = new ExamFlow({
            onChanged: (courseId) => this.refreshCourse(courseId),
        });
        this.nav = new SceneNav({
            joinLabel: "加入課程",
            onJoin: () => this.joinModal.open(),
            onProfile: () => this.profileModal.open(this.user),
            onPrev: () => this.previousPlanet(),
            onNext: () => this.nextPlanet(),
            tools: [
                { label: "✏️ 考試清單", onClick: () => this.currentExamPlanet && this.examFlow.openExamList(this.currentExamPlanet.mesh.userData.course) },
                { label: "📖 成績與解析", onClick: () => this.currentExamPlanet && this.examFlow.openResults(this.currentExamPlanet.mesh.userData.course) },
            ],
        });
        this.createSubjectHUDDOM();

        this.bindEvents();
        this.createBackBtnDOM();
    }

    /** 登入成功後呼叫：載入這位學生修的課，一門課一顆星球 */
    async start(user) {
        this.user = user;
        try {
            await this.loadCourses();
        } catch (err) {
            toast(err.message || "載入課程失敗", "error", 6000);
        }
    }

    createBackBtnDOM() {
        const btnHTML = `<button id="backGalaxyBtn" class="back-btn">⬅ 返回宇宙總覽</button>`;
        document.body.insertAdjacentHTML('beforeend', btnHTML);

        document.getElementById('backGalaxyBtn').addEventListener('click', () => {
            this.returnToGalaxy();
        });
    }
    
    createLights() {
        const ambient = new THREE.AmbientLight(0xffffff, 2);
        this.scene.add(ambient);
        const directional = new THREE.DirectionalLight(0xffffff, 3);
        directional.position.set(10, 10, 10);
        this.scene.add(directional);
    }

    createOrbits() {
        // 建立只在「左下角」出現的黃色軌道弧線
        const material = new THREE.LineBasicMaterial({ 
            color: 0xffe84a, 
            transparent: true, 
            opacity: .6 
        });
        
        for (let i = 0; i < 5; i++) {
            // 使用 EllipseCurve 建立橢圓軌道，透過調整起訖角度只截取左下角片段
            const curve = new THREE.EllipseCurve(
                0, 3,                 // 圓心位置稍微偏左下
                25 + i * 15, 3 + i * 1,  // 橫向與縱向半徑
                Math.PI * 1.25,          // 起始角度（左下角區域）
                Math.PI * 1.249,          // 結束角度
                false,                   // 順時針
                Math.PI * 0.03           // 旋轉角度
            );

            const points = curve.getPoints(50);
            const geometry = new THREE.BufferGeometry().setFromPoints(
                points.map(p => new THREE.Vector3(p.x, p.y, -15 - i * 5))
            );
            const arcLine = new THREE.Line(geometry, material);
            this.scene.add(arcLine);
        }
    }

    createStars() {
        const geometry = new THREE.BufferGeometry();
        const vertices = [];
        for (let i = 0; i < 3000; i++) {
            vertices.push(
                (Math.random() - 0.5) * 500,
                (Math.random() - 0.5) * 500,
                (Math.random() - 0.5) * 500
            );
        }
        geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
        this.starField = new THREE.Points(
            geometry,
            new THREE.PointsMaterial({ color: 0xffffff, size: 0.5 })
        );
        this.scene.add(this.starField);
    }

    // ---------------------------------------------------------------- 課程 ⇄ 星球

    static TEXTURES = ["/planet1.webp", "/planet2.webp", "/planet3.webp", "/planet4.webp"];

    async loadCourses() {
        const [courses, exams] = await Promise.all([
            api.courses({ mine: 1, per_page: 100 }),
            api.exams({ per_page: 100 }),   // 學生只會拿到自己已修課程中、已發佈或已關閉的考卷
        ]);
        const byCourse = new Map();
        for (const e of exams.data) {
            if (!byCourse.has(e.course.course_id)) byCourse.set(e.course.course_id, []);
            byCourse.get(e.course.course_id).push(e);
        }
        courses.data.forEach((course, index) => this.createCoursePlanet(course, byCourse.get(course.course_id) ?? [], index));

        this.currentIndex = 0;
        if (this.planets.length) slidePlanets(this.planets, this.currentIndex);
        this.updateHUD();
        this.updateCharacter();
    }

    /** 這門課的 HUD 數字：等級由後端算好（course.level），可考數與平均分由考卷列表算 */
    summarize(course, exams) {
        const startable = exams.filter((e) => e.my_attempts.can_start || e.my_attempts.in_progress_attempt_id).length;
        const scored = exams.filter((e) => e.my_attempts.best_score !== null);
        const avg = scored.length ? Math.round(scored.reduce((sum, e) => sum + e.my_attempts.best_score, 0) / scored.length) : null;
        // 等級與 XP 進度一律以後端為準；剛載入還沒拿到時退回 Lv.1
        const lv = course?.level ?? { level: 1, xp: 0, xp_into_level: 0, xp_for_next: 100, progress_pct: 0 };
        return { level: `Lv. ${lv.level}`, progress: lv, exams: startable, avgScore: avg };
    }

    createCoursePlanet(course, exams, index) {
        const texture = MainScene.TEXTURES[course.course_id % MainScene.TEXTURES.length];
        const planet = new Planet(course.name, 0xffffff, index * 12, 3, texture);
        planet.mesh.userData.course = { course_id: course.course_id, name: course.name };
        planet.mesh.userData.details = this.summarize(course, exams);
        this.scene.add(planet.mesh);
        this.planets.push(planet);
        return planet;
    }

    /** 剛加入一門課：新增星球並切過去 */
    async addCoursePlanet(course) {
        let exams = [];
        try {
            exams = (await api.exams({ course_id: course.course_id, per_page: 100 })).data;
        } catch {
            /* 沒有考卷資料也能先顯示星球 */
        }
        this.createCoursePlanet(course, exams, this.planets.length);
        this.currentIndex = this.planets.length - 1;
        slidePlanets(this.planets, this.currentIndex);
        this.updateHUD();
        setTimeout(() => this.updateCharacter(), 1000);
    }

    /** 退選一門課：移除對應星球、釋放 3D 資源、修正目前索引並重新排列 */
    removeCoursePlanet(courseId) {
        const idx = this.planets.findIndex((p) => p.mesh.userData.course.course_id === courseId);
        if (idx === -1) return;
        const [planet] = this.planets.splice(idx, 1);
        this.scene.remove(planet.mesh);
        planet.mesh.geometry?.dispose();
        const mat = planet.mesh.material;
        if (mat) {
            mat.map?.dispose?.();
            mat.dispose();
        }
        // 目前索引若超出範圍（例如退掉最後一顆），夾回有效範圍
        if (this.currentIndex >= this.planets.length) {
            this.currentIndex = Math.max(0, this.planets.length - 1);
        }
        if (this.planets.length) slidePlanets(this.planets, this.currentIndex);
        this.updateHUD();
        this.updateCharacter();
    }

    /** 作答或交卷之後，重新計算這門課的 HUD */
    async refreshCourse(courseId) {
        const planet = this.planets.find((p) => p.mesh.userData.course.course_id === courseId);
        if (!planet) return;
        try {
            // 等級放在課程資料裡，交卷後 XP 會變，兩個都要重新拿
            const [exams, courses] = await Promise.all([
                api.exams({ course_id: courseId, per_page: 100 }),
                api.courses({ mine: 1, per_page: 100 }),
            ]);
            planet.mesh.userData.details = this.summarize(courses.data.find((c) => c.course_id === courseId), exams.data);
            this.updateHUD();
        } catch {
            /* HUD 數字晚點再更新也沒關係 */
        }
    }

    createJoinPlanet() {
        this.joinPlanet = new Planet("加入課程", 0x888888, 0, 2.0, "/join-planet.webp");
        placeCornerPlanet(this.joinPlanet.mesh, this.camera);   // 左上角，位置依畫面寬度調整
        this.scene.add(this.joinPlanet.mesh);
    }

    // 建立浮動提示字樣 DOM
    createHoverTooltipDOM() {
        const tooltipHTML = `<div id="hoverTooltip" class="hover-tooltip"></div>`;
        document.body.insertAdjacentHTML("beforeend", tooltipHTML);
        this.hoverTooltip = document.getElementById("hoverTooltip");
    }

    // 顯示或隱藏提示字樣並跟隨滑鼠
    updateHoverTooltip(text, x, y) {
        if (!this.hoverTooltip) return;

        if (text) {
            this.hoverTooltip.innerText = text;
            this.hoverTooltip.style.left = `${x}px`;
            this.hoverTooltip.style.top = `${y}px`;
            this.hoverTooltip.classList.add("visible");
        } else {
            this.hoverTooltip.classList.remove("visible");
        }
    }

    createCharacter() {
        this.character = new Character();
        this.scene.add(this.character.mesh);
        this.updateCharacter();
    }

    updateCharacter() {
        const currentPlanet = this.planets[this.currentIndex];
        this.character.mesh.visible = !!currentPlanet;   // 還沒有任何課程就先不顯示小人
        if (currentPlanet) {
            // 1. 直接複製當前星球在 3D 空間中的座標 (X, Y, Z 全部同步)
            this.character.mesh.position.copy(currentPlanet.mesh.position);
            
            // 2. 讓小人站在星球正上方 (星球半徑約為 3，因此 Y 軸加上 3.5 確保剛好踩在球面上)
            this.character.mesh.position.y = currentPlanet.mesh.position.y + 6.5;
        }
    }

    // 進入特定星球的考試視圖
    enterExamScene(planet) {
        this.isExamMode = true;
        this.currentExamPlanet = planet;

        // 隱藏 HUD，顯示返回按鈕
        document.getElementById('subjectHUD').style.display = 'none';
        document.getElementById('backGalaxyBtn').classList.add('active');
        this.nav.setMode("course");

        // 在星球上方生成旗幟、書本、鉛筆
        this.examGroup = new THREE.Group();

        // 1. 旗幟擺在中間偏右
        const flag = createFlag(planet.name);
        flag.position.set(0.2, 2, -0.5);
        this.examGroup.add(flag);

        // 2. 書本擺在左側，呈現「成績與解答」
        const book = createBook();
        book.position.set(-1.8, 3, 0.8);
        this.examGroup.add(book);

        // 3. 鉛筆懸空在右側上方，在 update() 裡上下輕輕飄動
        const pencil = createPencil();
        pencil.position.set(1.6, 5.2, 0.5);
        pencil.userData.baseY = 5.2;
        this.examPencil = pencil;
        this.examGroup.add(pencil);

        planet.mesh.add(this.examGroup);

        // 將考試物件掛載到該星球的 mesh 上，跟隨星球同步旋轉
        planet.mesh.add(this.examGroup);

        // 執行鏡頭飛入動畫
        flyToPlanet(this.camera, planet.mesh, () => {
            this.isAnimating = false; // <--- 【修改】等飛入動畫完全結束後，才解除鎖定
            console.log(`已成功進入【${planet.name}】考試場景！`);
        });
    }

    // 返回宇宙總覽
    returnToGalaxy() {
        if (this.isAnimating) return;
        this.isAnimating = true;

        // 1. 移除掛載在星球身上的考試物件群組
        if (this.currentExamPlanet && this.examGroup) {
            this.currentExamPlanet.mesh.remove(this.examGroup);
            this.examGroup = null;
            this.currentExamPlanet = null;
        }

        // 2. 切換 DOM 介面顯示
        document.getElementById('backGalaxyBtn').classList.remove('active');
        document.getElementById('subjectHUD').style.display = '';
        this.nav.setMode("galaxy");

        // 3. 取得目前中心星球的位置作為視線焦點，讓相機退回正上方偏遠的完美總覽視角
        const currentPlanet = this.planets[this.currentIndex];
        const targetPos = currentPlanet.mesh.position;

        // 讓相機回到以「該星球 X 軸為中心，上方高度 8、深度 25」的位置
        const returnPosition = {
            x: targetPos.x,
            y: targetPos.y + 10,   // 保持在星球上方高度 8
            z: targetPos.z + 40   // 拉遠距離
        };
        
        // 讓相機的視線焦點精準看著該星球中心
        const returnLookAt = {
            x: targetPos.x,
            y: targetPos.y,
            z: targetPos.z
        };

        gsap.to(this.camera.position, {
            x: returnPosition.x,
            y: returnPosition.y,
            z: returnPosition.z,
            duration: 1.5,
            ease: "power2.inOut",
            onUpdate: () => {
                // 動態更新視線，確保飛行過程中鏡頭都是盯著星球中心
                this.camera.lookAt(returnLookAt.x, returnLookAt.y, returnLookAt.z);
            },
            onComplete: () => {
                // 動畫結束後強制精準對齊，解除鎖定
                this.camera.position.set(returnPosition.x, returnPosition.y, returnPosition.z);
                this.camera.lookAt(returnLookAt.x, returnLookAt.y, returnLookAt.z);
                this.isAnimating = false;
                this.isExamMode = false;
                console.log("已成功返回宇宙總覽");
            }
        });
    }

    // --- 新增：建立右上角科目 HUD 面板 DOM ---
    createSubjectHUDDOM() {
        const hudHTML = `
            <div id="subjectHUD" class="subject-hud">
                <h2 id="hudTitle">載入中...</h2>
                <p>目前等級：<span id="hudLevel">-</span></p>
                <div class="hud-xp">
                    <div class="hud-xp-track"><i id="hudXpFill"></i></div>
                    <span id="hudXpText" class="hud-xp-text"></span>
                </div>
                <div class="hud-stats">
                    <p>可考測驗：<span id="hudExams">-</span> 份</p>
                    <p>平均分數：<span id="hudScore">-</span> 分</p>
                </div>
            </div>
        `;
        document.body.insertAdjacentHTML('beforeend', hudHTML);
        this.updateHUD(); // 初始化時更新第一顆星球的資料
    }

    // 更新 HUD 顯示內容
    updateHUD() {
        this.nav.setCount(this.planets.length);
        const currentPlanet = this.planets[this.currentIndex];
        const fill = document.getElementById('hudXpFill');
        const xpText = document.getElementById('hudXpText');
        if (!currentPlanet) {
            document.getElementById('hudTitle').innerText = '還沒有加入任何課程';
            document.getElementById('hudLevel').innerText = '-';
            document.getElementById('hudExams').innerText = '-';
            document.getElementById('hudScore').innerText = '-';
            if (fill) fill.style.width = '0%';
            if (xpText) xpText.innerText = '';
            return;
        }
        const details = currentPlanet.mesh.userData.details;

        document.getElementById('hudTitle').innerText = `科目：${currentPlanet.name}`;
        document.getElementById('hudLevel').innerText = details.level;
        document.getElementById('hudExams').innerText = details.exams;
        document.getElementById('hudScore').innerText = details.avgScore ?? '-';

        const p = details.progress;
        if (fill && xpText && p) {
            fill.style.width = `${p.progress_pct}%`;
            xpText.innerText = `距下一級 ${Math.max(0, p.xp_for_next - p.xp_into_level)} XP（${p.xp_into_level}/${p.xp_for_next}）`;
        }
    }

    bindEvents() {
        window.addEventListener("mousemove", (event) => {
            if (!window.matchMedia("(hover: hover)").matches) return;   // 觸控裝置沒有滑入效果，點完會一直亮著
            // 若有彈窗開啟，隱藏提示字樣並中斷 3D Hover
            if (
                document.querySelector(".modal-overlay.active") ||
                document.querySelector(".quiz-modal-overlay.active") ||
                event.target.closest(".modal-overlay.active") ||
                event.target.closest(".quiz-modal-overlay.active")
            ) {
                this.updateHoverTooltip(null);
                document.body.style.cursor = "default";
                return;
            }

            this.mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
            this.mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;
            this.raycaster.setFromCamera(this.mouse, this.camera);

            const objects = this.planets.map(p => p.mesh);
            objects.push(this.character.mesh);
            objects.push(this.joinPlanet.mesh);

            // 進入考試場景後，將書本、鉛筆、旗幟納入射線偵測
            if (this.isExamMode && this.examGroup) {
                this.examGroup.traverse(child => {
                    if (child.isMesh) objects.push(child);
                });
            }

            const intersects = this.raycaster.intersectObjects(objects, true);

            // 重置游標、發光與提示字樣
            document.body.style.cursor = "default";
            this.updateHoverTooltip(null);
            this.planets.forEach(p => p.mesh.material.emissive.setHex(0x000000));
            this.joinPlanet.mesh.material.emissive.setHex(0x000000);
            this.character.mesh.traverse(child => {
                if (child.isMesh && child.material.emissive) {
                    child.material.emissive.setHex(0x000000);
                }
            });
            if (this.examGroup) {
                this.examGroup.traverse(child => {
                    if (child.isMesh && child.material.emissive) {
                        child.material.emissive.setHex(0x000000);
                    }
                });
            }

            if (intersects.length > 0) {
                const hovered = intersects[0].object;

                if (
                    this.joinPlanet &&
                    (hovered === this.joinPlanet.mesh || this.joinPlanet.mesh.getObjectById(hovered.id))
                ) {
                    document.body.style.cursor = "pointer";
                    this.updateHoverTooltip("加入課程", event.clientX, event.clientY);
                    if (this.joinPlanet.mesh.material && this.joinPlanet.mesh.material.emissive) {
                        this.joinPlanet.mesh.material.emissive.setHex(0x00aaff);
                        this.joinPlanet.mesh.material.emissiveIntensity = 0.8;
                    }
                    return;
                }

                // 往上尋找所屬群組的 userData.type（適用於 Group 結構的書本與鉛筆）
                let targetObj = hovered;
                let objectType = targetObj.userData.type;
                while (!objectType && targetObj.parent) {
                    targetObj = targetObj.parent;
                    objectType = targetObj.userData.type;
                }

                if (this.isExamMode && objectType === "exam_book") {
                    document.body.style.cursor = "pointer";
                    this.updateHoverTooltip("成績與解析", event.clientX, event.clientY);
                    targetObj.traverse(child => {
                        if (child.isMesh && child.material.emissive) {
                            child.material.emissive.setHex(0x444444);
                        }
                    });
                    return;
                }

                if (this.isExamMode && objectType === "exam_pencil") {
                    document.body.style.cursor = "pointer";
                    this.updateHoverTooltip("考試清單", event.clientX, event.clientY);
                    targetObj.traverse(child => {
                        if (child.isMesh && child.material.emissive) {
                            child.material.emissive.setHex(0x444444);
                        }
                    });
                    return;
                }

                // 原有星球與角色 Hover 邏輯
                if (hovered.userData.type === "planet" || hovered === this.joinPlanet.mesh) {
                    document.body.style.cursor = "pointer";
                    let rootMesh = hovered;
                    while (rootMesh.parent && rootMesh.parent !== this.scene) {
                        if (rootMesh.parent.type === "Mesh") rootMesh = rootMesh.parent;
                        else break;
                    }
                    if (rootMesh.material && rootMesh.material.emissive) {
                        rootMesh.material.emissive.setHex(0xffaa00);
                        rootMesh.material.emissiveIntensity = 0.5;
                    }
                } else if (hovered === this.character.mesh || this.character.mesh.getObjectById(hovered.id)) {
                    document.body.style.cursor = "pointer";
                }
        }
    });

        window.addEventListener("click", (event) => {
            // 1. 如果正在播放動畫，直接返回
            if (this.isAnimating) return;
            if (!(event.target instanceof HTMLCanvasElement)) return;   // 點到按鈕或面板，不要穿透到後面的星球

            // 2. 如果點擊的是任何 Modal 內部容器或當前已有 Modal 啟用中，直接返回，避免穿透點擊到 3D 物件
            if (event.target.closest('.modal-box') || event.target.closest('.quiz-box')) return;
            if (document.querySelector('.modal-overlay.active') || document.querySelector('.quiz-modal-overlay.active')) return;

            this.mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
            this.mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;
            this.raycaster.setFromCamera(this.mouse, this.camera);

            const objects = this.planets.map(p => p.mesh);
            objects.push(this.character.mesh);
            objects.push(this.joinPlanet.mesh);

            // 如果在考試模式下，把考試場景中的物件（鉛筆、書本等）加入點擊判定
            if (this.isExamMode && this.examGroup) {
                this.examGroup.traverse(child => {
                    if (child.isMesh) objects.push(child);
                });
            }

            const intersects = this.raycaster.intersectObjects(objects, true);
            if (intersects.length === 0) return;

            const clicked = intersects[0].object;

            // 檢查點擊到什麼
            if (clicked === this.joinPlanet.mesh || clicked.parent === this.joinPlanet.mesh) {
                this.updateHoverTooltip(null);
                    this.joinModal.open();
                return;
            }

            if (clicked === this.character.mesh || this.character.mesh.getObjectById(clicked.id)) {
                this.updateHoverTooltip(null);
                    this.profileModal.open(this.user);
                return;
            }

            // 檢查是否點擊到考試鉛筆
            if (clicked.userData.type === "exam_pencil" || clicked.parent?.userData.type === "exam_pencil") {
                if (this.currentExamPlanet) {
                    this.updateHoverTooltip(null);
                    this.examFlow.openExamList(this.currentExamPlanet.mesh.userData.course);
                }
                return;
            }

            // 檢查是否點擊到成績書本
            if (clicked.userData.type === "exam_book" || clicked.parent?.userData.type === "exam_book") {
                if (this.currentExamPlanet) {
                    this.updateHoverTooltip(null);
                    this.examFlow.openResults(this.currentExamPlanet.mesh.userData.course);
                }
                return;
            }

            if (clicked.userData.type === "planet") {
                if (this.isAnimating || this.isExamMode) return;

                const targetIndex = this.planets.findIndex(p => p.mesh === clicked || p.mesh.getObjectById(clicked.id));
                
                if (targetIndex !== -1) {
                    if (targetIndex !== this.currentIndex) {
                        this.goToPlanet(targetIndex);   // 點到非中心的星球 → 切換過去（等同按方向鍵）
                        return;
                    }
                    this.isAnimating = true;
                    const targetPlanet = this.planets[targetIndex];
                    if (targetPlanet) {
                        this.enterExamScene(targetPlanet);
                    }
                }
            }
        });
    }

    nextPlanet() {
        if (this.isExamMode || this.isAnimating || !this.planets.length) return;

        this.currentIndex++;
        if (this.currentIndex >= this.planets.length) {
            this.currentIndex = 0;
        }
        slidePlanets(this.planets, this.currentIndex);
        this.updateHUD(); // <--- 切換星球時同步更新 HUD 資訊
        setTimeout(() => {
            this.updateCharacter();
        }, 1000);
    }

    previousPlanet() {
        if (this.isExamMode || this.isAnimating || !this.planets.length) return;

        this.currentIndex--;
        if (this.currentIndex < 0) {
            this.currentIndex = this.planets.length - 1;
        }
        slidePlanets(this.planets, this.currentIndex);
        this.updateHUD(); // <--- 切換星球時同步更新 HUD 資訊
        setTimeout(() => {
            this.updateCharacter();
        }, 1000);
    }

    /** 直接切換到指定索引的星球（滑鼠點星球用） */
    goToPlanet(index) {
        if (this.isExamMode || this.isAnimating || !this.planets.length) return;
        if (index < 0 || index >= this.planets.length || index === this.currentIndex) return;
        this.currentIndex = index;
        slidePlanets(this.planets, this.currentIndex);
        this.updateHUD();
        setTimeout(() => {
            this.updateCharacter();
        }, 1000);
    }

    /** 視窗大小改變（手機轉向、縮放視窗）：重新安排角落的星球與鏡頭 */
    onResize() {
        placeCornerPlanet(this.joinPlanet.mesh, this.camera);
        if (this.isExamMode && !this.isAnimating && this.currentExamPlanet) fitExamCamera(this.camera, this.currentExamPlanet.mesh);
    }

    update() {
        if (this.starField) {
            this.starField.rotation.y += 0.0002;
        }
        this.planets.forEach(planet => {
            planet.mesh.rotation.y += 0.005;
        });
        if (this.joinPlanet) {
            this.joinPlanet.mesh.rotation.y += 0.005;
        }
        if (this.examPencil?.parent) {
            this.examPencil.position.y = this.examPencil.userData.baseY + Math.sin(performance.now() / 600) * 0.12;
        }
        this.updateCharacter();
    }
}
