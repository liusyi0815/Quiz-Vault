import * as THREE from "three";

import "./ui.css";
import { MainScene } from "./scenes/MainScene";
import { TeacherScene } from "./scenes/TeacherScene";
import { AuthTransition } from "./auth/AuthTransition";
import { AuthModal } from "./auth/AuthModal";
import { api, apiEvents } from "./api";
import { AuthUI } from "./ui/AuthUI";

const scene =
    new THREE.Scene();

const camera = new THREE.PerspectiveCamera(
    60,
    window.innerWidth / window.innerHeight,
    0.1,
    1000
);
// 將 Y 軸拉高（例如從 5 改為 8），Z 軸拉遠（例如從 20 改為 25），俯視整個星系
camera.position.set(0, 8, 25);

const renderer =
    new THREE.WebGLRenderer({

        antialias: true

    });

// 手機螢幕的像素密度高，用 1 倍畫會糊；但最多 1.5 倍，太高會耗電、變慢
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(

    window.innerWidth,

    window.innerHeight

);

const appContainer = document.getElementById('app');
appContainer.appendChild(renderer.domElement);

const mainScene =
    new MainScene(
        scene,
        camera
    );

const teacherScene = new TeacherScene(scene, camera);

// 登入前只有燈光與星空背景；進入角色的場景後才建立星球與介面
mainScene.createLights();
mainScene.createStars();
let activeRole = null; // "student" | "teacher" | null
if (import.meta.env.DEV) window.__app = { mainScene, teacherScene, camera, get role() { return activeRole; } };   // 只在開發模式：方便除錯與自動化測試

window.addEventListener(
    "keydown",
    (event) => {
        const sc = activeRole === "teacher" ? teacherScene : activeRole === "student" ? mainScene : null;

        // Esc：先關掉最上層的彈窗；沒有彈窗時，若在星球表面就返回宇宙總覽。
        //（確認框 confirmBox 有自己的 Esc 處理且會攔截，不會走到這裡。）
        if (event.key === "Escape") {
            const overlays = document.querySelectorAll(".modal-overlay.active, .quiz-modal-overlay.active");
            if (overlays.length) {
                const top = overlays[overlays.length - 1];
                // 作答視窗要走「先離開」的流程（存好答案、停止計時），不能只是把畫面藏起來
                if (top.id === "quizModal") document.getElementById("closeQuizBtn").click();
                else top.classList.remove("active");
                event.preventDefault();
                return;
            }
            if (sc && sc.isExamMode && !sc.isAnimating) {
                sc.returnToGalaxy();
                event.preventDefault();
            }
            return;
        }

        // 在輸入框打字、或有視窗開著時，方向鍵不要切換星球
        if (event.target.closest("input, textarea, select")) return;
        if (document.querySelector(".modal-overlay.active, .quiz-modal-overlay.active, .auth-layer:not(.hidden)")) return;

        if (!sc) return;
        if (event.key === "ArrowRight") sc.nextPlanet();
        if (event.key === "ArrowLeft") sc.previousPlanet();
    }
);

function animate() {

    requestAnimationFrame(
        animate
    );

    if (activeRole === "teacher") teacherScene.update();
    else if (activeRole === "student") mainScene.update();
    else if (mainScene.starField) mainScene.starField.rotation.y += 0.0002;   // 身分選擇與登入：星空緩慢自轉

    renderer.render(
        scene,
        camera
    );
}

animate();
// 監聽視窗大小改變，自動修正長寬比，解決星球變橢圓形的問題
window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    if (activeRole) (activeRole === "teacher" ? teacherScene : mainScene).onResize();
});

// 觸控：在星空上左右滑動切換星球（往左滑＝下一顆）。只認單指、起點在 3D 畫面上的滑動。
let swipe = null;
renderer.domElement.addEventListener("pointerdown", (e) => {
    swipe = e.pointerType === "mouse" || !e.isPrimary ? null : { x: e.clientX, y: e.clientY, t: performance.now() };
});
renderer.domElement.addEventListener("pointercancel", () => (swipe = null));
renderer.domElement.addEventListener("pointerup", (e) => {
    if (!swipe || !e.isPrimary) return;
    const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y, ms = performance.now() - swipe.t;
    swipe = null;
    if (Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(dy) * 1.5 || ms > 800) return;
    const sc = activeRole === "teacher" ? teacherScene : activeRole === "student" ? mainScene : null;
    if (dx < 0) sc?.nextPlanet();
    else sc?.previousPlanet();
});

// ---------------------------------------------------------------- 登入流程
// 有有效的登入（session cookie）就直接進入對應的場景；沒有就先選身分、再登入。
const auth = new AuthUI(); // 只用來處理「被要求先改密碼」

// 使用中途登入逾時（401）：重新整理回到登入畫面，作答內容已經存在伺服器上
apiEvents.addEventListener("unauthenticated", () => location.reload());

const ROLE_NAME = { student: "學生", teacher: "老師" };

async function enterUniverse(role, user) {
    activeRole = role;
    if (role === "teacher") {
        teacherScene.starField = mainScene.starField; // 共用同一片星空
        teacherScene.init();
        await teacherScene.start(user);
    } else {
        mainScene.init();
        await mainScene.start(user);
    }
}

/** 登入成功後檢查身分與是否須改密碼。回傳字串＝要顯示給使用者的錯誤。 */
async function acceptUser(selectedRole, user) {
    if (user.role === "admin") {
        await api.logout().catch(() => {});
        return "這是管理員帳號，請前往 /admin 登入。";
    }
    if (user.role !== selectedRole) {
        await api.logout().catch(() => {});
        return `這個帳號是「${ROLE_NAME[user.role] ?? user.role}」，請按「重新選擇身分」選擇正確的身分。`;
    }
    if (user.must_change_password) {
        authModal.hide();
        await auth.forceChangePassword();
        user = (await api.me()).user;
    }
    authModal.hide();
    await enterUniverse(selectedRole, user);
}

const authModal = new AuthModal({
    onSuccess: ({ role, user }) => acceptUser(role, user),
    onBackToRoleSelect: () => {
        authModal.hide();
        authTransition.resetAndShow();
    },
});

const authTransition = new AuthTransition({
    skyImage: "/sky-bg.png",
    studentUfoImage: "/ufo-student.png",
    teacherUfoImage: "/ufo-teacher.png",
    onComplete: (role) => authModal.mount(role),
});

async function boot() {
    let user = null;
    try {
        user = (await api.me()).user;
    } catch (err) {
        if (err.status !== 401) console.error(err);
    }
    if (user && (user.role === "student" || user.role === "teacher")) {
        const msg = await acceptUser(user.role, user);
        if (!msg) return;
    } else if (user) {
        await api.logout().catch(() => {}); // 管理員：回到身分選擇，並請他走 /admin
    }
    authTransition.mount();
}

boot();
