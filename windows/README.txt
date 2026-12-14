TTPQ AI Studio cho Photoshop (Windows)
======================================

Cần: Photoshop 25 trở lên, quyền Administrator, Windows 10/11 (x64 hoặc ARM64), tài khoản ChatGPT.
Không cần cài Node.js: bộ cài tự lo.

CÀI ĐẶT (3 bước)
1. Chuột phải file ZIP → Extract All. Giữ nguyên các file trong cùng một thư mục.
2. Nhấp đúp "Setup TTPQ AI Studio.cmd".
   Nếu Windows hiện "Windows protected your PC": bấm More info → Run anyway.
   Lần đầu mất vài phút để tải Node.js và Codex.
   Bộ cài nhắc tắt Photoshop, rồi Windows hỏi quyền Administrator để chép plugin vào
   Photoshop: chọn Yes. Plugin được cài thẳng, không qua Creative Cloud, nên không gặp lỗi
   "Compatible app required".
3. Mở Photoshop → Plugins → TTPQ AI Studio → Cài đặt → "Đăng nhập bằng trình duyệt".

Connector tự chạy khi đăng nhập Windows (nếu bạn chọn Y lúc cài). Khi cần mở tay:
shortcut "TTPQ Connector" trên Desktop, hoặc nút "Mở Connector" trong panel.

CẬP NHẬT
Panel tự kiểm tra bản mới mỗi ngày. Khi có, vào Cài đặt → Phiên bản → "Cập nhật".
Sau khi cập nhật, tắt hẳn Photoshop: Connector tự cài plugin mới (Windows hỏi quyền
Administrator, chọn Yes), rồi mở lại Photoshop.

GỠ CÀI ĐẶT
Nhấp đúp "Uninstall TTPQ AI Studio.cmd".

GẶP LỖI?
Cài đặt → Phiên bản → "Sao chép chẩn đoán", rồi gửi nội dung đó cho người hỗ trợ.
Nhật ký Connector: %USERPROFILE%\TTPQ AI Studio Connection\connector.log
