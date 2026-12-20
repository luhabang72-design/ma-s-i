# Ma Sói online

Game Ma Sói chơi nhiều người qua trình duyệt. Ai có link là vào chơi, không cần tài khoản.

## Đưa lên mạng miễn phí (Render)

1. Tạo tài khoản GitHub tại https://github.com/signup
2. Tạo kho mới: https://github.com/new , đặt tên `ma-soi`, chọn **Public**, bấm **Create repository**.
3. Bấm **uploading an existing file**, kéo thả 4 file: `server.js`, `package.json`, `index.html`, `README.md`, rồi bấm **Commit changes**.
4. Tạo tài khoản Render tại https://render.com , chọn đăng nhập bằng GitHub.
5. Bấm **New +** > **Web Service** > chọn kho `ma-soi`.
6. Điền: Language **Node**, Build Command `npm install`, Start Command `npm start`, Instance Type **Free**. Bấm **Deploy Web Service**.
7. Đợi vài phút đến khi thấy chữ **Live**. Link game nằm ở góc trên, dạng `https://ma-soi-xxxx.onrender.com`. Gửi link đó cho bạn bè.

## Lưu ý
- Gói miễn phí sẽ "ngủ" sau 15 phút không ai vào. Lần mở đầu tiên sau đó mất khoảng 1 phút để thức dậy.
- Khi máy chủ ngủ hoặc khởi động lại, ván đang chơi sẽ mất.
- Mỗi link là một làng: mọi người vào cùng một phòng chờ.

## Chạy thử trên máy
Cài Node.js, mở thư mục này trong terminal, chạy `npm install` rồi `npm start`, mở http://localhost:3000
