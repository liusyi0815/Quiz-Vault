import { defineConfig } from "vite";
import { resolve } from "node:path";

// 開發時：瀏覽器只連 Vite（5173），/api 由 Vite 轉給 PHP 後端（8000）。
// 對瀏覽器來說前後端是同一個網站，所以 cookie 與 CSRF 都不用特別處理，也不需要 CORS。
// 後端網址可用環境變數改：VITE_BACKEND=http://localhost:8080 npm run dev
const backend = process.env.VITE_BACKEND || "http://localhost:8000";

// 管理後台是第二個頁面（admin.html），網址 /admin 對應到它
const adminRoute = {
    name: "admin-route",
    configureServer(server) {
        server.middlewares.use((req, _res, next) => {
            if (req.url && /^\/admin\/?(\?.*)?$/.test(req.url)) req.url = "/admin.html";
            next();
        });
    },
    configurePreviewServer(server) {
        server.middlewares.use((req, _res, next) => {
            if (req.url && /^\/admin\/?(\?.*)?$/.test(req.url)) req.url = "/admin.html";
            next();
        });
    },
};

export default defineConfig({
    plugins: [adminRoute],
    build: {
        rollupOptions: {
            input: { main: resolve(import.meta.dirname, "index.html"), admin: resolve(import.meta.dirname, "admin.html") },
        },
    },
    server: {
        port: 5173,
        proxy: {
            "/api": { target: backend, changeOrigin: false },
        },
    },
    preview: {
        port: 4173,
        proxy: {
            "/api": { target: backend, changeOrigin: false },
        },
    },
});
