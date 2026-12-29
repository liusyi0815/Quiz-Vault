import gsap from "gsap";

/**
 * 鏡頭與星球的距離。畫面越窄（手機直向）左右看得到的範圍越小，要退遠一點，
 * 不然星球上的書本、鉛筆轉到兩側時會跑出畫面。寬螢幕維持原本的 9.5。
 */
export function examViewDistance(camera) {
    return Math.max(9.5, 10.5 / camera.aspect);
}

/** 視窗大小改變（例如手機轉向）時，把已經停在星球前的鏡頭重新擺好 */
export function fitExamCamera(camera, targetMesh) {
    const p = targetMesh.position;
    camera.position.set(p.x, p.y + 7, p.z + examViewDistance(camera));
    camera.lookAt(p.x, p.y + 8, p.z);
}

/**
 * 左上角「加入／創建課程」星球的位置：寬螢幕在原本的 x = -20；
 * 畫面比較窄時往中間移、縮小一點，才不會跑出畫面。
 */
export function placeCornerPlanet(mesh, camera) {
    const halfWidth = Math.tan((camera.fov * Math.PI) / 360) * 25 * camera.aspect;   // 25：鏡頭到這顆星球的深度
    const scale = Math.min(1, Math.max(0.6, halfWidth / 14));
    mesh.scale.setScalar(scale);
    mesh.position.set(-Math.min(20, halfWidth - 2 * scale - 0.8), 15, 0);
}

/**
 * 執行鏡頭飛入星球的動畫
 * @param {THREE.PerspectiveCamera} camera - 相機物件
 * @param {THREE.Mesh} targetMesh - 目標星球的 mesh
 * @param {Function} onComplete - 動畫播完後的回調函數
 */
export function flyToPlanet(camera, targetMesh, onComplete) {
    if (!targetMesh || !targetMesh.position) {
        console.error("flyToPlanet 錯誤：目標 mesh 不存在");
        if (onComplete) onComplete();
        return;
    }

    const targetPosition = targetMesh.position;
    
    // 計算停在星球前方的安全位置
    const endPosition = {
        x: targetPosition.x,
        y: targetPosition.y + 7,
        z: targetPosition.z + examViewDistance(camera)
    };

    const endLookAt = {
        x: targetPosition.x,
        y: targetPosition.y+8,
        z: targetPosition.z
    };

    const tl = gsap.timeline({
        onUpdate: () => {
            camera.lookAt(endLookAt.x, endLookAt.y, endLookAt.z);
        },
        onComplete: () => {
            if (onComplete) onComplete();
        }
    });

    tl.to(camera.position, {
        x: endPosition.x,
        y: endPosition.y,
        z: endPosition.z,
        duration: 1.5,
        ease: "power2.inOut"
    });
}