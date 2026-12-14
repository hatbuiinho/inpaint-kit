# Thay đổi

## 0.6.6
- Nút "Chép ảnh" trong thẻ tài liệu: chép ảnh đang hiện (gộp các layer đang bật) vào clipboard dưới dạng PNG, chỉ vùng chọn nếu có (ngoài vùng chọn trong suốt), không thì cả canvas. Ảnh lớn hơn 4096 px được thu nhỏ. Cần Connector 0.6.6.

## 0.6.5
- Sửa lỗi "Sửa vùng chọn" thỉnh thoảng ghép nhầm một vùng khác (ảnh như bị dời lên/xuống): khi model trả ảnh bị dời khung hoặc zoom nhiều, "Căn lệch ảnh trả về" giờ tìm được độ lệch tới khoảng 35% khung và zoom 80–125% (trước chỉ vài chục pixel).
- Báo khi nền quanh vùng chọn vẫn khác nhiều sau khi căn, để chạy lại.

## 0.6.4
- Sửa lỗi plugin không lên bản mới sau khi cập nhật: Connector chờ Photoshop tắt hẳn mới cài plugin, rồi kiểm tra lại phiên bản Adobe báo. Khi cập nhật, panel nhắc tắt Photoshop.
- Nút Cài lại plugin dùng cùng cách đó.
- Windows: plugin được cài thẳng vào thư mục plugin của Photoshop (cần quyền Administrator) thay vì qua Creative Cloud, sửa lỗi "Compatible app required" khi Creative Cloud không nhận ra Photoshop.

## 0.6.3
- Panel báo khi plugin đang chạy cũ hơn Connector (chưa khởi động lại Photoshop hoặc trình cài của Adobe lỗi), kèm nút Cài lại plugin.

## 0.6.2
- Sửa lỗi trên Windows: "Sửa vùng chọn" tạo xong ảnh nhưng không chèn được layer (Incorrect type for typedarray).

## 0.6.1
- Sửa lỗi bộ cài macOS và Windows dừng ở bước "Chuẩn bị Codex" khi thư mục cài có dấu cách; Connector trên Windows cũng không khởi động được vì lỗi này.
- Cập nhật trong panel tự giải nén bằng Node, không cần tar.exe của Windows.

## 0.6.0
- Bộ cài macOS (Node riêng, ứng dụng TTPQ Connector, tự chạy khi đăng nhập) và bộ gỡ cài cho cả hai hệ điều hành.
- Cập nhật plugin và Connector ngay trong panel từ GitHub Releases, có quay lại bản trước.
- Đăng nhập ChatGPT trong panel (trình duyệt hoặc mã thiết bị), thẻ tài khoản và hạn mức Codex.
- Cập nhật Codex CLI trong panel, chạy thử trước khi chuyển.
- Panel tự tìm thư mục Connector, nút Mở Connector, nút Sao chép chẩn đoán.
- Giao diện mới: tác vụ nhanh, biến thể, tiến trình theo giai đoạn, Cài đặt riêng.
- Khớp màu nền, căn lệch, khớp grain cho vùng sửa; nhanh hơn khoảng 2 lần.
