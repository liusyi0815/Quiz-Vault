import * as THREE from "three";
import gsap from "gsap";
import { Planet } from "../objects/Planet";
import { Character } from "../objects/Character";
import { slidePlanets } from "../animations/PlanetSlide";
import { fitExamCamera, flyToPlanet, placeCornerPlanet } from "../animations/CameraFly";
import { createFlag, createAttendanceBook, createRedPencil } from "../objects/ExamObjects";
import { api, describeError } from "../api.js";
import { confirmBox, esc, toast, withBusy } from "../ui/dom.js";
import { ProfileModal } from "../ui/ProfileModal";
import { SceneNav } from "../ui/SceneNav.js";
import { ExamQuestionEditor } from "../ui/ExamQuestionEditor";
import { AttemptGrader } from "../ui/AttemptGrader.js";
import { ExamSettings } from "../ui/ExamSettings.js";
import { CourseManager } from "../ui/CourseManager.js";
import { CourseStats } from "../ui/CourseStats.js";
import { exportGrades } from "../ui/gradeExport.js";

export class TeacherScene {
    constructor(scene, camera) {
        this.scene = scene;
        this.camera = camera;
        this.planets = [];
        this.currentIndex = 0;
        this.raycaster = new THREE.Raycaster();
        this.mouse = new THREE.Vector2();
        this.isAnimating = false;
        this.isExamMode = false;
        this.currentExamPlanet = null;
        this.examGroup = null;
        this.isInitialized = false;

        // 資料都來自後端（start() 載入）：依課程名稱存放
        this.teacherExamsBySubject = {};   // 課程名稱 → [{ id, title, time, status, questionCount }]
        this.studentResultsBySubject = {}; // 課程名稱 → [{ ... }]（作答結果列表）
        this.examStatsBySubject = {};      // 課程名稱 → { avg }
        this.courseByName = {};            // 課程名稱 → 後端的課程
        this.user = null;
    }

    /** 登入成功後呼叫：載入這位老師開的課，一門課一顆星球 */
    async start(user) {
        this.user = user;
        try {
            const res = await api.courses({ mine: 1, per_page: 100 });
            for (const course of res.data) await this.addCoursePlanetFromApi(course, false);
        } catch (err) {
            toast(err.message || "載入課程失敗", "error", 6000);
        }
        if (this.planets.length) {
            slidePlanets(this.planets, this.currentIndex);
            this.updateHUD();
        } else {
            this.updateHUD();
            toast("你還沒有開任何課程，點左上角金色星球建立第一門課", "info", 6000);
        }
    }

    async loadCourseData(course) {
        const name = course.name;
        this.courseByName[name] = course;
        const exams = (await api.exams({ course_id: course.course_id, per_page: 100 })).data;
        this.teacherExamsBySubject[name] = exams.map((e) => ({
            id: e.exam_id,
            title: e.title,
            time: `${e.duration_min} 分鐘`,
            status: e.effective_status,
            questionCount: e.question_count,
        }));
        const withAttempts = exams.filter((e) => e.status !== "draft");
        const stats = await Promise.all(withAttempts.map((e) => api.examStats(e.exam_id).catch(() => null)));
        const avgs = stats.filter((x) => x && x.data && x.data.attempts > 0).map((x) => x.data.avg_score);
        this.examStatsBySubject[name] = { avg: avgs.length ? Math.round(avgs.reduce((a, b) => a + b, 0) / avgs.length) : 0 };
    }

    async addCoursePlanetFromApi(course, focus = true) {
        await this.loadCourseData(course).catch(() => {});
        const textures = ["/planet5.webp", "/planet6.webp", "/planet7.webp", "/planet8.webp"];
        const idx = this.planets.length;
        const planet = new Planet(course.name, 0xffffff, idx * 12, 3, textures[idx % textures.length]);
        planet.mesh.userData.course = course;
        planet.mesh.userData.details = { level: "授課中", exams: 0, avgScore: 0 };
        this.scene.add(planet.mesh);
        this.planets.push(planet);
        if (focus) {
            this.currentIndex = this.planets.length - 1;
            slidePlanets(this.planets, this.currentIndex);
            this.updateHUD();
            setTimeout(() => this.updateCharacter(), 1000);
        }
    }

    init() {
        if (this.isInitialized) return;
        this.isInitialized = true;

        if (!this.scene.children.some(obj => obj.isLight)) {
            this.createLights();
        }
        if (!this.starField) {
            this.createStars();
        }

        this.createOrbits();
        this.createPlanets();
        this.createCreateCoursePlanet();
        this.createCharacter();

        this.createHoverTooltipDOM();
        this.createCreateCourseModalDOM();
        this.createTeacherInfoModalDOM();
        this.nav = new SceneNav({
            joinLabel: "創建課程",
            onJoin: () => document.getElementById("createCourseModal").classList.add("active"),
            onProfile: () => this.profileModal.open(this.user),
            onPrev: () => this.previousPlanet(),
            onNext: () => this.nextPlanet(),
            tools: [
                { label: "✏️ 考卷管理", onClick: () => this.currentExamPlanet && this.openExamEditor(this.currentExamPlanet.name) },
                { label: "📋 考試結果", onClick: () => this.currentExamPlanet && this.openExamResultsList(this.currentExamPlanet.name) },
            ],
        });
        this.createSubjectHUDDOM();
        this.createBackBtnDOM();
        this.createExamEditorModalDOM();
        this.createExamResultsModalDOM();
        this.courseManager = new CourseManager();
        this.courseStats = new CourseStats();
        this.examSettings = new ExamSettings({ onSaved: () => this.refreshExams(this.editingSubject) });
        this.grader = new AttemptGrader({ onChanged: () => this.resultsSubject && this.openExamResultsList(this.resultsSubject) });

        this.bindEvents();
    }

    createBackBtnDOM() {
        const btnHTML = `<button id="teacherBackGalaxyBtn" class="back-btn">⬅ 返回宇宙總覽</button>
            <button id="teacherBankBtn" class="back-btn bank-btn">📚 題庫</button>`;
        document.body.insertAdjacentHTML("beforeend", btnHTML);
        document.getElementById("teacherBackGalaxyBtn").addEventListener("click", () => {
            this.returnToGalaxy();
        });
        document.getElementById("teacherBankBtn").addEventListener("click", () => {
            const course = this.courseByName[this.currentExamPlanet?.name];
            if (course) this.questionEditor.openBank(course);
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
        const material = new THREE.LineBasicMaterial({
            color: 0xffe84a,
            transparent: true,
            opacity: 0.6
        });

        for (let i = 0; i < 5; i++) {
            const curve = new THREE.EllipseCurve(
                0, 3,
                25 + i * 15, 3 + i * 1,
                Math.PI * 1.25,
                Math.PI * 1.249,
                false,
                Math.PI * 0.03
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

    getSubjectStats(subjectName) {
        const exams = this.teacherExamsBySubject[subjectName] || [];
        return {
            examsCount: exams.length,
            studentsCount: 0,
            avgScore: this.examStatsBySubject[subjectName]?.avg ?? 0
        };
    }

    createPlanets() {
        // 星球在 start() 依後端課程建立
    }

    createCreateCoursePlanet() {
        this.createCoursePlanet = new Planet("創建課程", 0xffd700, 0, 2.0, "/join-planet-teacher.webp");
        placeCornerPlanet(this.createCoursePlanet.mesh, this.camera);   // 左上角，位置依畫面寬度調整
        this.createCoursePlanet.mesh.userData.type = "create_course_planet";
        this.scene.add(this.createCoursePlanet.mesh);
    }

    createHoverTooltipDOM() {
        if (document.getElementById("teacherHoverTooltip")) return;
        const tooltipHTML = `<div id="teacherHoverTooltip" class="hover-tooltip"></div>`;
        document.body.insertAdjacentHTML("beforeend", tooltipHTML);
        this.hoverTooltip = document.getElementById("teacherHoverTooltip");
    }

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
        if (currentPlanet && this.character) {
            this.character.mesh.position.copy(currentPlanet.mesh.position);
            this.character.mesh.position.y = currentPlanet.mesh.position.y + 6.5;
        }
    }

    createSubjectHUDDOM() {
        if (document.getElementById("teacherSubjectHUD")) return;
        const hudHTML = `
            <div id="teacherSubjectHUD" class="subject-hud">
                <h2 id="teacherHudTitle">載入中...</h2>
                <div class="hud-stats">
                    <p>目前等級：<span id="teacherHudLevel">-</span></p>
                    <p>已建考卷：<span id="teacherHudExams">-</span> 份</p>
                    <p>班級均分：<span id="teacherHudScore">-</span> 分</p>
                </div>
            </div>
        `;
        document.body.insertAdjacentHTML("beforeend", hudHTML);
        this.updateHUD();
    }

    updateHUD() {
        this.nav.setCount(this.planets.length);
        const currentPlanet = this.planets[this.currentIndex];
        if (!currentPlanet) {
            document.getElementById("teacherHudTitle").innerText = this.user ? "還沒有開設任何課程" : "載入中...";
            return;
        }
        const stats = this.getSubjectStats(currentPlanet.name);
        currentPlanet.mesh.userData.details.exams = stats.examsCount;
        currentPlanet.mesh.userData.details.avgScore = stats.avgScore;

        document.getElementById("teacherHudTitle").innerText = `課程：${currentPlanet.name}`;
        document.getElementById("teacherHudLevel").innerText = currentPlanet.mesh.userData.details.level;
        document.getElementById("teacherHudExams").innerText = stats.examsCount;
        document.getElementById("teacherHudScore").innerText = stats.avgScore;
    }

    createCreateCourseModalDOM() {
        if (document.getElementById("createCourseModal")) return;
        const modalHTML = `
            <div id="createCourseModal" class="modal-overlay">
                <div class="modal-box">
                    <h3>創建新課程星球</h3>
                    <p style="font-size: 14px; color: #000000; margin-bottom: 15px;">請輸入要建立的課程名稱</p>
                    <input type="text" id="newCourseNameInput" placeholder="例如：物理" maxlength="100" />
                    <div class="modal-actions">
                        <button class="btn-cancel" id="closeCreateCourseBtn">取消</button>
                        <button class="btn-confirm" id="submitCreateCourseBtn">確認創建</button>
                    </div>
                </div>
            </div>
        `;
        document.body.insertAdjacentHTML("beforeend", modalHTML);

        document.getElementById("closeCreateCourseBtn").addEventListener("click", () => {
            document.getElementById("createCourseModal").classList.remove("active");
        });

        document.getElementById("submitCreateCourseBtn").addEventListener("click", async () => {
            const inputEl = document.getElementById("newCourseNameInput");
            const btn = document.getElementById("submitCreateCourseBtn");
            const courseName = inputEl.value.trim();
            if (!courseName) {
                toast("請輸入課程名稱", "error");
                return;
            }
            if (this.courseByName[courseName]) {
                toast("你已經有同名的課程了", "error");
                return;
            }
            btn.disabled = true;
            try {
                const course = (await api.createCourse({ name: courseName })).data;
                await this.addCoursePlanetFromApi(course, true);
                inputEl.value = "";
                document.getElementById("createCourseModal").classList.remove("active");
                toast("課程已建立", "success");
            } catch (err) {
                toast(describeError(err), "error", 5000);
            } finally {
                btn.disabled = false;
            }
        });
    }

    createTeacherInfoModalDOM() {
        this.questionEditor = new ExamQuestionEditor({
            onSaved: (examId, count) => {
                for (const list of Object.values(this.teacherExamsBySubject)) {
                    const e = list.find((x) => x.id === examId);
                    if (e) e.questionCount = count;
                }
                if (this.currentExamPlanet) this.renderTeacherExamList(this.currentExamPlanet.name);
            },
        });
        this.profileModal = new ProfileModal({
            role: "teacher",
            getCourses: () => this.planets.map((p) => p.name),
        });
    }

    enterExamScene(planet) {
        this.isExamMode = true;
        this.currentExamPlanet = planet;

        const hudEl = document.getElementById("teacherSubjectHUD");
        if (hudEl) hudEl.style.display = "none";
        document.getElementById("teacherBackGalaxyBtn").classList.add("active");
        document.getElementById("teacherBankBtn").classList.add("active");
        this.nav.setMode("course");

        this.examGroup = new THREE.Group();

        const flag = createFlag(planet.name);
        flag.position.set(0.2, 2, -0.5);
        this.examGroup.add(flag);

        const book = createAttendanceBook();
        book.position.set(-1.8, 3, 0.8);
        this.examGroup.add(book);

        // 紅筆懸空在星球上方（筆尖離地面約 1 個單位），並在 update() 裡上下輕輕飄動
        const pencil = createRedPencil();
        pencil.position.set(1.6, 5.2, 0.5);
        pencil.userData.baseY = 5.2;
        this.examPencil = pencil;
        this.examGroup.add(pencil);

        planet.mesh.add(this.examGroup);

        flyToPlanet(this.camera, planet.mesh, () => {
            this.isAnimating = false;
        });
    }

    returnToGalaxy() {
        if (this.isAnimating) return;
        this.isAnimating = true;

        if (this.currentExamPlanet && this.examGroup) {
            this.currentExamPlanet.mesh.remove(this.examGroup);
            this.examGroup = null;
            this.examPencil = null;
            this.currentExamPlanet = null;
        }

        document.getElementById("teacherBackGalaxyBtn").classList.remove("active");
        document.getElementById("teacherBankBtn").classList.remove("active");
        const hudEl = document.getElementById("teacherSubjectHUD");
        if (hudEl) hudEl.style.display = "";
        this.nav.setMode("galaxy");
        this.updateHUD();

        const currentPlanet = this.planets[this.currentIndex];
        const targetPos = currentPlanet.mesh.position;

        const returnPosition = {
            x: targetPos.x,
            y: targetPos.y + 10,
            z: targetPos.z + 40
        };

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
                this.camera.lookAt(returnLookAt.x, returnLookAt.y, returnLookAt.z);
            },
            onComplete: () => {
                this.camera.position.set(returnPosition.x, returnPosition.y, returnPosition.z);
                this.camera.lookAt(returnLookAt.x, returnLookAt.y, returnLookAt.z);
                this.isAnimating = false;
                this.isExamMode = false;
            }
        });
    }

    // 鉛筆點擊：編輯考試列表 Modal
    createExamEditorModalDOM() {
        if (document.getElementById("teacherExamEditorModal")) return;
        const modalHTML = `
            <div id="teacherExamEditorModal" class="quiz-modal-overlay">
                <div class="result-box">
                    <h3 id="teacherExamEditorTitle">編輯考試列表</h3>

                    <div style="background: rgba(255,255,255,0.65); padding: 14px; border-radius: 10px; margin-bottom: 16px; color: #1a1a1a;">
                        <div style="font-weight: bold; margin-bottom: 8px;">新增考試場次</div>
                        <div style="display: flex; gap: 8px; flex-wrap: wrap;">
                            <input type="text" id="newExamTitleInput" placeholder="考卷名稱，例如：第二次小考" style="flex: 2; min-width: 180px; padding: 8px; border-radius: 6px; border: 1px solid #888;" />
                            <input type="text" id="newExamTimeInput" placeholder="限時（例如：20 分鐘）" style="flex: 1; min-width: 120px; padding: 8px; border-radius: 6px; border: 1px solid #888;" />
                            <button type="button" id="addExamItemBtn" class="btn-confirm" style="padding: 8px 14px; border: none; border-radius: 6px; cursor: pointer; font-weight: bold;">＋ 新增考卷</button>
                        </div>
                    </div>

                    <div id="teacherExamListContainer" class="exam-list"></div>

                    <div class="modal-actions" style="margin-top: 20px;">
                        <button type="button" class="btn-cancel" id="closeExamEditorBtn" style="width: 100%;">關閉視窗</button>
                    </div>
                    <div class="course-tools">
                        <button type="button" class="exam-item-btn" id="courseSettingsBtn">課程設定（名稱、章節、修課學生）</button>
                        <button type="button" class="auth-link danger-link" id="deleteCourseBtn">刪除這門課程</button>
                    </div>
                </div>
            </div>
        `;
        document.body.insertAdjacentHTML("beforeend", modalHTML);
        document.getElementById("deleteCourseBtn").addEventListener("click", () => this.deleteCurrentCourse());
        document.getElementById("courseSettingsBtn").addEventListener("click", () => {
            const c = this.courseByName[this.editingSubject];
            if (c) this.courseManager.open(c);
        });

        document.getElementById("closeExamEditorBtn").addEventListener("click", () => {
            document.getElementById("teacherExamEditorModal").classList.remove("active");
            this.updateHUD();
        });

        document.getElementById("addExamItemBtn").addEventListener("click", async () => {
            if (!this.currentExamPlanet) return;
            const subjectName = this.currentExamPlanet.name;
            const course = this.courseByName[subjectName];
            const titleEl = document.getElementById("newExamTitleInput");
            const timeEl = document.getElementById("newExamTimeInput");
            const title = titleEl.value.trim();
            const minutes = parseInt(timeEl.value.replace(/[^0-9]/g, ""), 10) || 30;
            if (!title) return toast("請輸入考卷名稱", "error");
            if (minutes < 1 || minutes > 600) return toast("限時請填 1～600 分鐘", "error");
            try {
                const e = (await api.createExam({ course_id: course.course_id, title, duration_min: minutes })).data;
                this.teacherExamsBySubject[subjectName].push({
                    id: e.exam_id, title: e.title, time: `${e.duration_min} 分鐘`, status: e.effective_status, questionCount: e.question_count,
                });
                titleEl.value = "";
                timeEl.value = "";
                this.renderTeacherExamList(subjectName);
                toast("已建立草稿考卷，請按「編輯題目」加入題目後再發佈", "success", 4500);
            } catch (err) {
                toast(describeError(err), "error", 5000);
            }
        });
    }

    /** 刪除目前這門課：連同章節、題目、考卷、學生作答一起刪除，要先確認 */
    async deleteCurrentCourse() {
        const name = this.editingSubject;
        const course = this.courseByName[name];
        if (!course) return;
        const exams = this.teacherExamsBySubject[name] || [];
        const msg = `確定要刪除課程「${name}」嗎？這門課底下的章節、題目、${exams.length} 份考卷，以及學生的修課與作答紀錄都會一併刪除，無法復原。`;
        if (!(await confirmBox(msg, { title: "系統提醒", okText: "確認刪除", danger: true }))) return;
        const btn = document.getElementById("deleteCourseBtn");
        await withBusy(btn, async () => {
            try {
                await api.deleteCourse(course.course_id, true);
                toast("課程已刪除", "success");
                document.getElementById("teacherExamEditorModal").classList.remove("active");
                setTimeout(() => location.reload(), 900);   // 重新載入，星球會依最新的課程重排
            } catch (err) {
                toast(describeError(err), "error", 5000);
            }
        });
    }

    /** 重新向後端拿這門課的考卷（設定改了標題、限時之後） */
    async refreshExams(subjectName) {
        const course = this.courseByName[subjectName];
        if (!course) return;
        await this.loadCourseData(course).catch(() => {});
        if (document.getElementById("teacherExamEditorModal").classList.contains("active")) this.renderTeacherExamList(subjectName);
        this.updateHUD();
    }

    openExamEditor(subjectName) {
        this.editingSubject = subjectName;
        document.getElementById("teacherExamEditorTitle").innerText = `【${subjectName}】編輯考試列表`;
        this.renderTeacherExamList(subjectName);
        document.getElementById("teacherExamEditorModal").classList.add("active");
    }

    renderTeacherExamList(subjectName) {
        const container = document.getElementById("teacherExamListContainer");
        const exams = this.teacherExamsBySubject[subjectName] || [];
        const STATUS = { draft: "草稿", published: "已發佈", ended: "已結束", closed: "已關閉" };

        if (exams.length === 0) {
            container.innerHTML = `<p style="color: #333; text-align: center; padding: 16px;">目前尚無考卷，請在上方新增第一份測驗。</p>`;
            return;
        }

        container.innerHTML = "";
        exams.forEach((exam) => {
            const card = document.createElement("div");
            card.className = "exam-item-card";
            const act =
                exam.status === "draft" ? `<button type="button" class="exam-item-btn" data-act="edit">編輯題目</button>
                    <button type="button" class="exam-item-btn" data-act="publish">發佈</button>
                    <button type="button" class="btn-cancel" data-act="delete" style="padding: 6px 10px; border-radius: 6px; border: none; cursor: pointer; font-size: 13px;">刪除</button>`
                : exam.status === "published" ? `<button type="button" class="exam-item-btn" data-act="unpublish" title="還沒有人作答時，可以撤回成草稿再修改">撤回</button>
                    <button type="button" class="exam-item-btn" data-act="close">關閉</button>` : "";
            const settingsBtn = `<button type="button" class="exam-item-btn" data-act="settings">設定</button>`;
            card.innerHTML = `
                <div>
                    <div class="exam-item-title">${esc(exam.title)}</div>
                    <div class="exam-item-meta">${STATUS[exam.status] ?? exam.status} ｜ 題數：${exam.questionCount} 題 ｜ 限時：${esc(exam.time)}</div>
                </div>
                <div class="exam-item-acts">${settingsBtn}${act}</div>
            `;
            card.querySelectorAll("[data-act]").forEach((btn) =>
                btn.addEventListener("click", async () => {
                    const act = btn.dataset.act;
                    try {
                        if (act === "edit") {
                            this.questionEditor.open(this.courseByName[subjectName], exam);
                            return;
                        }
                        if (act === "settings") {
                            this.examSettings.open(exam.id);
                            return;
                        }
                        if (act === "unpublish") {
                            if (!(await confirmBox(`要把「${exam.title}」撤回成草稿嗎？撤回後學生看不到這份考卷，你可以再改題目和設定。`, { okText: "撤回" }))) return;
                            await api.unpublishExam(exam.id);
                            exam.status = "draft";
                            toast("已撤回成草稿", "success");
                            this.renderTeacherExamList(subjectName);
                            this.updateHUD();
                            return;
                        }
                        if (act === "delete") {
                            await api.deleteExam(exam.id);
                            this.teacherExamsBySubject[subjectName] = exams.filter((e) => e.id !== exam.id);
                        } else {
                            const r = (await (act === "publish" ? api.publishExam(exam.id) : api.closeExam(exam.id))).data;
                            exam.status = r.status;
                        }
                        this.renderTeacherExamList(subjectName);
                        this.updateHUD();
                    } catch (err) {
                        const d = err.details?.[0];
                        toast(
                            err.code === "EXAM_PUBLISH_CHECK_FAILED" ? "還不能發佈：考卷需要先有題目（請按「編輯題目」）"
                            : err.code === "HAS_ATTEMPTS" ? "已經有學生作答過，不能撤回。可以改用「關閉」，或在「設定」延長結束時間。"
                            : describeError(err), "error", 6000);
                    }
                })
            );
            container.appendChild(card);
        });
    }

    // 書本點擊：考試結果列表 Modal
    createExamResultsModalDOM() {
        if (document.getElementById("teacherExamResultsModal")) return;
        const modalHTML = `
            <div id="teacherExamResultsModal" class="quiz-modal-overlay">
                <div class="result-box">
                    <h3 id="teacherResultsTitle">考試結果列表</h3>
                    <div id="teacherResultsContent"></div>
                    <div class="modal-actions" style="margin-top: 20px;">
                        <button type="button" class="btn-confirm" id="closeExamResultsBtn" style="width: 100%;">關閉視窗</button>
                    </div>
                </div>
            </div>
        `;
        document.body.insertAdjacentHTML("beforeend", modalHTML);

        document.getElementById("closeExamResultsBtn").addEventListener("click", () => {
            document.getElementById("teacherExamResultsModal").classList.remove("active");
        });
    }

    async openExamResultsList(subjectName) {
        document.getElementById("teacherResultsTitle").innerText = `【${subjectName}】考試結果列表`;
        const container = document.getElementById("teacherResultsContent");
        container.innerHTML = `<p style="color:#333;text-align:center;padding:20px;">載入中…</p>`;
        document.getElementById("teacherExamResultsModal").classList.add("active");

        const exams = (this.teacherExamsBySubject[subjectName] || []).filter((e) => e.status !== "draft");
        let results = [];
        try {
            const lists = await Promise.all(exams.map((e) => api.examAttempts(e.id, { per_page: 100 })));
            lists.forEach((res, i) =>
                res.data.forEach((a) => {
                    if (a.status === "in_progress") return;
                    results.push({
                        attemptId: a.attempt_id,
                        name: a.student?.username ?? a.user?.username ?? a.username ?? "（學生）",
                        email: a.student?.email ?? a.user?.email ?? a.email ?? "",
                        examTitle: exams[i].title,
                        score: Number(a.total_score ?? 0),
                        pending: Number(a.pending_manual_grading ?? 0),
                        passed: a.passed,
                        submittedAt: (a.submitted_at ?? "").replace("T", " ").slice(0, 16),
                    });
                })
            );
        } catch (err) {
            container.innerHTML = `<p style="color:#b00020;text-align:center;padding:20px;">${esc(describeError(err))}</p>`;
            return;
        }
        results.sort((a, b) => (a.submittedAt < b.submittedAt ? 1 : -1));
        const graded = results.filter((r) => !r.pending);
        const avgScore = graded.length ? Math.round(graded.reduce((sum, r) => sum + r.score, 0) / graded.length) : 0;
        const passCount = results.filter((r) => r.passed === true).length;

        const rowsHTML = results.length > 0
            ? results.map(r => `
                <div class="wrong-question-item result-row" data-attempt="${r.attemptId}" data-who="${esc(r.name)}" role="button" tabindex="0" title="點一下查看作答${r.pending ? "並給分" : ""}" style="background: rgba(47, 56, 62, 0.85); border-color: rgba(255, 215, 0, 0.45); color: #fff; display: flex; justify-content: space-between; align-items: center; gap: 12px; cursor: pointer;">
                    <div>
                        <div style="font-weight: bold; color: #ffd700;">${esc(r.name)}${r.email ? `（${esc(r.email)}）` : ""}</div>
                        <div style="font-size: 13px; color: #e5e7eb; margin-top: 2px;">${esc(r.examTitle)}</div>
                        <div style="font-size: 12px; color: #9ca3af; margin-top: 2px;">繳交時間：${esc(r.submittedAt)}</div>
                    </div>
                    <div style="text-align: right;">
                        <div style="font-size: 18px; font-weight: bold; color: ${r.passed ? "#63ff7f" : "#ff6b81"};">${r.score} 分</div>
                        <div style="font-size: 12px; color: ${r.pending ? "#ffd700" : "#ddd"};">${r.pending ? `有 ${r.pending} 題待評分，點我給分` : r.passed ? "及格" : "未及格"}</div>
                    </div>
                </div>
            `).join("")
            : `<p style="color: #333; text-align: center; padding: 20px;">目前尚無學生作答紀錄。</p>`;

        container.innerHTML = `
            <div class="result-stat-card">
                <div class="result-stat-item">
                    <p style="font-size: 14px; color: #aaa;">作答份數</p>
                    <span>${results.length} 份</span>
                </div>
                <div class="result-stat-item">
                    <p style="font-size: 14px; color: #aaa;">平均分數</p>
                    <span style="color: #ffd700;">${avgScore} 分</span>
                </div>
                <div class="result-stat-item">
                    <p style="font-size: 14px; color: #aaa;">及格份數</p>
                    <span style="color: #63ff7f;">${passCount} 份</span>
                </div>
            </div>
            <button type="button" class="exam-item-btn" id="openCourseStatsBtn" style="width:auto;margin:4px 0 12px">📊 看統計圖表</button>
            ${exams.length ? `<div class="qe-line grade-export">
                <select id="gradeExportExam" aria-label="要匯出的考卷"><option value="">全部考卷</option>${exams.map((e) => `<option value="${e.id}">${esc(e.title)}</option>`).join("")}</select>
                <button type="button" class="exam-item-btn" id="gradeExportBtn">匯出成績（CSV）</button>
            </div>` : ""}
            <h4 style="color: #232323; margin-bottom: 10px; font-size: 16px;">學生作答明細（點一筆可查看、評分）：</h4>
            <div class="result-rows">
                ${rowsHTML}
            </div>
        `;
        document.getElementById("openCourseStatsBtn").onclick = () =>
            this.courseStats.open(this.courseByName[subjectName], this.teacherExamsBySubject[subjectName] || []);
        document.getElementById("gradeExportBtn")?.addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
            const id = document.getElementById("gradeExportExam").value;
            try {
                const n = await exportGrades(this.courseByName[subjectName], id ? exams.filter((x) => String(x.id) === id) : exams);
                toast(n ? `已匯出 ${n} 筆成績` : "還沒有學生作答，沒有成績可以匯出", n ? "success" : "info");
            } catch (err) {
                toast(describeError(err), "error", 5000);
            }
        }));
        container.querySelectorAll(".result-row").forEach((row) => {
            const go = () => this.grader.open(row.dataset.attempt, row.dataset.who);
            row.onclick = go;
            row.onkeydown = (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), go());
        });
        this.resultsSubject = subjectName;
    }

    bindEvents() {
        window.addEventListener("mousemove", (event) => {
            if (!window.matchMedia("(hover: hover)").matches) return;   // 觸控裝置沒有滑入效果，點完會一直亮著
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
            if (this.character) objects.push(this.character.mesh);
            if (this.createCoursePlanet) objects.push(this.createCoursePlanet.mesh);

            if (this.isExamMode && this.examGroup) {
                this.examGroup.traverse(child => {
                    if (child.isMesh) objects.push(child);
                });
            }

            const intersects = this.raycaster.intersectObjects(objects, true);

            document.body.style.cursor = "default";
            this.updateHoverTooltip(null);
            this.planets.forEach(p => p.mesh.material.emissive.setHex(0x000000));
            if (this.createCoursePlanet) {
                this.createCoursePlanet.mesh.material.emissive.setHex(0x000000);
            }
            if (this.character) {
                this.character.mesh.traverse(child => {
                    if (child.isMesh && child.material.emissive) {
                        child.material.emissive.setHex(0x000000);
                    }
                });
            }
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
                    this.createCoursePlanet &&
                    (hovered === this.createCoursePlanet.mesh || this.createCoursePlanet.mesh.getObjectById(hovered.id))
                ) {
                    document.body.style.cursor = "pointer";
                    this.updateHoverTooltip("創建課程", event.clientX, event.clientY);
                    if (this.createCoursePlanet.mesh.material && this.createCoursePlanet.mesh.material.emissive) {
                        this.createCoursePlanet.mesh.material.emissive.setHex(0xffd700);
                        this.createCoursePlanet.mesh.material.emissiveIntensity = 0.7;
                    }
                    return;
                }

                let targetObj = hovered;
                let objectType = targetObj.userData.type;
                while (!objectType && targetObj.parent) {
                    targetObj = targetObj.parent;
                    objectType = targetObj.userData.type;
                }

                if (this.isExamMode && objectType === "exam_book") {
                    document.body.style.cursor = "pointer";
                    this.updateHoverTooltip("考試結果列表", event.clientX, event.clientY);
                    targetObj.traverse(child => {
                        if (child.isMesh && child.material.emissive) {
                            child.material.emissive.setHex(0x444444);
                        }
                    });
                    return;
                }

                if (this.isExamMode && objectType === "exam_pencil") {
                    document.body.style.cursor = "pointer";
                    this.updateHoverTooltip("編輯考試列表", event.clientX, event.clientY);
                    targetObj.traverse(child => {
                        if (child.isMesh && child.material.emissive) {
                            child.material.emissive.setHex(0x444444);
                        }
                    });
                    return;
                }

                if (hovered.userData.type === "planet") {
                    document.body.style.cursor = "pointer";
                    if (hovered.material && hovered.material.emissive) {
                        hovered.material.emissive.setHex(0xffaa00);
                        hovered.material.emissiveIntensity = 0.5;
                    }
                } else if (this.character && (hovered === this.character.mesh || this.character.mesh.getObjectById(hovered.id))) {
                    document.body.style.cursor = "pointer";
                }
            }
        });

        window.addEventListener("click", (event) => {
            if (this.isAnimating) return;
            if (!(event.target instanceof HTMLCanvasElement)) return;   // 點到按鈕或面板，不要穿透到後面的星球
            if (event.target.closest(".modal-box") || event.target.closest(".quiz-box") || event.target.closest(".result-box")) return;
            if (document.querySelector(".modal-overlay.active") || document.querySelector(".quiz-modal-overlay.active")) return;

            this.mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
            this.mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;
            this.raycaster.setFromCamera(this.mouse, this.camera);

            const objects = this.planets.map(p => p.mesh);
            if (this.character) objects.push(this.character.mesh);
            if (this.createCoursePlanet) objects.push(this.createCoursePlanet.mesh);

            if (this.isExamMode && this.examGroup) {
                this.examGroup.traverse(child => {
                    if (child.isMesh) objects.push(child);
                });
            }

            const intersects = this.raycaster.intersectObjects(objects, true);
            if (intersects.length === 0) return;

            const clicked = intersects[0].object;

            if (
                this.createCoursePlanet &&
                (clicked === this.createCoursePlanet.mesh || clicked.parent === this.createCoursePlanet.mesh)
            ) {
                document.getElementById("createCourseModal").classList.add("active");
                return;
            }

            if (this.character && (clicked === this.character.mesh || this.character.mesh.getObjectById(clicked.id))) {
                this.profileModal.open(this.user);
                return;
            }

            if (clicked.userData.type === "exam_pencil" || clicked.parent?.userData.type === "exam_pencil") {
                if (this.currentExamPlanet) {
                    this.openExamEditor(this.currentExamPlanet.name);
                }
                return;
            }

            if (clicked.userData.type === "exam_book" || clicked.parent?.userData.type === "exam_book") {
                if (this.currentExamPlanet) {
                    this.openExamResultsList(this.currentExamPlanet.name);
                }
                return;
            }

            if (clicked.userData.type === "planet") {
                if (this.isAnimating || this.isExamMode) return;
                const targetIndex = this.planets.findIndex(p => p.mesh === clicked || p.mesh.getObjectById(clicked.id));
                if (targetIndex !== -1) {
                    if (targetIndex !== this.currentIndex) {
                        this.goToPlanet(targetIndex);   // 點到非中心的星球 → 切換過去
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
        if (this.isExamMode || this.isAnimating || this.planets.length === 0) return;
        this.currentIndex++;
        if (this.currentIndex >= this.planets.length) {
            this.currentIndex = 0;
        }
        slidePlanets(this.planets, this.currentIndex);
        this.updateHUD();
        setTimeout(() => {
            this.updateCharacter();
        }, 1000);
    }

    previousPlanet() {
        if (this.isExamMode || this.isAnimating || this.planets.length === 0) return;
        this.currentIndex--;
        if (this.currentIndex < 0) {
            this.currentIndex = this.planets.length - 1;
        }
        slidePlanets(this.planets, this.currentIndex);
        this.updateHUD();
        setTimeout(() => {
            this.updateCharacter();
        }, 1000);
    }

    /** 直接切換到指定索引的星球（滑鼠點星球用） */
    goToPlanet(index) {
        if (this.isExamMode || this.isAnimating || this.planets.length === 0) return;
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
        placeCornerPlanet(this.createCoursePlanet.mesh, this.camera);
        if (this.isExamMode && !this.isAnimating && this.currentExamPlanet) fitExamCamera(this.camera, this.currentExamPlanet.mesh);
    }

    update() {
        if (this.starField) {
            this.starField.rotation.y += 0.0002;
        }
        this.planets.forEach(planet => {
            planet.mesh.rotation.y += 0.005;
        });
        if (this.createCoursePlanet) {
            this.createCoursePlanet.mesh.rotation.y += 0.005;
        }
        if (this.examPencil) {
            this.examPencil.position.y = this.examPencil.userData.baseY + Math.sin(performance.now() / 600) * 0.12;
        }
        this.updateCharacter();
    }
}