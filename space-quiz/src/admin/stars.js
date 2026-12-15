/**
 * 後台的星空背景：黑底、小白點，少數幾顆是方形的亮點（和使用者端的星空一樣），會慢慢閃。
 * 使用者設定「減少動態」時只畫一次、不閃。
 */
export function startStars() {
    const cv = document.createElement("canvas");
    cv.id = "aStars";
    cv.setAttribute("aria-hidden", "true");
    document.body.prepend(cv);
    const g = cv.getContext("2d");
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let stars = [];
    let w = 0;
    let h = 0;

    function resize() {
        const dpr = Math.min(devicePixelRatio || 1, 2);
        w = innerWidth;
        h = innerHeight;
        cv.width = w * dpr;
        cv.height = h * dpr;
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        const n = Math.round((w * h) / 4200);
        stars = Array.from({ length: n }, () => {
            const big = Math.random() < 0.025;
            return {
                x: Math.random() * w,
                y: Math.random() * h,
                s: big ? 3 + Math.random() * 2 : Math.random() < 0.3 ? 1.6 : 1,
                a: 0.35 + Math.random() * 0.65,
                p: Math.random() * Math.PI * 2,
                v: 0.4 + Math.random() * 1.2,
            };
        });
    }

    function draw(t) {
        g.clearRect(0, 0, w, h);
        for (const s of stars) {
            const a = still ? s.a : s.a * (0.65 + 0.35 * Math.sin(t / 1000 * s.v + s.p));
            g.fillStyle = `rgba(255,255,255,${a.toFixed(2)})`;
            g.fillRect(s.x, s.y, s.s, s.s);
        }
        if (!still) requestAnimationFrame(draw);
    }

    resize();
    addEventListener("resize", () => {
        resize();
        if (still) draw(0);
    });
    draw(0);
    if (!still) requestAnimationFrame(draw);
}
