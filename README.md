# TTPQ AI Studio — thử nghiệm ChatGPT / Codex

Bản thử này kiểm chứng đường tích hợp ảnh trước khi xây panel Photoshop.
Nó dùng phiên ChatGPT do Codex quản lý, không đọc cookie hay yêu cầu API key.
Hai lượt thử sử dụng hạn mức Codex của tài khoản đang đăng nhập.

## Chạy thử

Cần Node.js 22+ và Codex CLI. Có thể dùng bản Codex đã kiểm tra schema mà
không phải cài toàn cục:

```sh
npm exec --yes --package=@openai/codex@0.177.3 -- node probe.mjs status
npm exec --yes --package=@openai/codex@0.177.3 -- node probe.mjs login
npm exec --yes --package=@openai/codex@0.177.3 -- node probe.mjs probe
```

Bỏ qua lệnh `login` nếu `status` báo `chatgpt`. Khi cần đăng nhập, mở
URL do tiến trình in ra ngay trên máy đang chạy probe và giữ tiến trình mở.
Không chia sẻ URL đăng nhập. Nếu Codex đã có trong PATH, có thể chạy trực
tiếp bằng `node probe.mjs [status|login|probe]`.

## Tiêu chí đạt

Probe tạo một ảnh hai chiếc cốc trắng, rồi dùng chính ảnh đó để đổi màu
chiếc cốc bên trái. Nó đọc đúng một sự kiện `imageGeneration` theo ID lượt
cho mỗi tác vụ, lấy PNG từ `savedPath` và in đường dẫn tới hai bản sao
`generated.png` và `edited.png` trong thư mục tạm riêng. Probe không phân
tích đường dẫn trong câu trả lời văn bản hoặc dò tệp mới nhất.

Cần mở hai ảnh để kiểm tra chiếc cốc bên trái chuyển xanh, chiếc bên phải
vẫn trắng, và bố cục không lệch. Phép thử này chưa kiểm tra mask hay ghép
layer trong Photoshop.

[Tài liệu Codex App Server](https://learn.chatgpt.com/docs/app-server) ·
[Tạo và sửa ảnh trong Codex](https://learn.chatgpt.com/docs/image-generation)

## Bộ cài Windows

Trên Windows đã có **Adobe Creative Cloud Desktop và Photoshop 25+**, giải
nén `TTPQ-AI-Studio-Windows.zip` rồi nhấp đúp **Setup TTPQ AI Studio.cmd**.
Bộ cài tải Node/npm riêng cho ứng dụng, chuẩn bị Codex, đăng nhập ChatGPT
nếu cần, cài panel CCX qua Adobe và chạy Connector. Không cần cài Node
toàn hệ thống hay dùng UXP Developer Tool. Kết nối Internet cần cho lần cài.
Nếu Adobe hiện hộp thoại, xác nhận cài đặt. Mở panel Photoshop và bấm
**Kết nối** để cấp quyền thư mục một lần theo đường dẫn bộ cài in ra.
Shortcut **TTPQ Connector** trên Desktop dùng để mở lại Connector sau khi
khởi động lại Windows.

## Chạy panel Photoshop từ mã nguồn

1. Mở Photoshop 25.0 trở lên. Trong [Adobe UXP Developer Tool](https://developer.adobe.com/uxp/guides/how-to/developer-tools/), bật Developer Mode, thêm `plugin/manifest.json`, rồi chọn **Load**.
2. Mở Connector bằng cách nhấp đúp **TTPQ Connector.app** trên macOS
   hoặc **TTPQ Connector Windows.vbs** trên Windows (cần Windows Script Host).
   Giữ launcher cùng thư mục với mã nguồn. Máy cần Node.js 22+ và npm; lần
   đầu npm có thể cần tải Codex CLI. Connector chạy nền, không cần giữ
   cửa sổ mở. Phiên ChatGPT đã đăng nhập được tái sử dụng.

   Để dừng trên macOS, mở lại ứng dụng và chọn **Dừng**. Trên Windows,
   shortcut tới launcher có thể truyền đối số `/stop` để dừng Connector.
   Log chạy nền nằm trong `connector.log` của thư mục kết nối.

   Lệnh chạy tay tương đương, chỉ dùng nếu cần gỡ lỗi:

   ```sh
   npm exec --yes --package=@openai/codex@0.177.3 -- node helper.mjs
   ```

3. Mở panel **TTPQ AI Studio** và bấm **Kết nối** một lần. Chọn thư mục cố định **TTPQ AI Studio Connection** được in trong Terminal, không chọn thư mục `session-…` bên trong. Mặc định thư mục nằm trong thư mục người dùng trên cả macOS và Windows. Trên macOS có thể nhấn **⌘⇧G** để dán đường dẫn; trên Windows có thể dán vào thanh địa chỉ của hộp chọn thư mục.
4. Khi mở lại Photoshop hoặc khởi động lại helper, panel tự dùng quyền đã lưu và tìm phiên mới. Nếu trước đây đã dùng thư mục `InpaintKit-Connection-…`, chọn thư mục cố định mới một lần.
5. Để thử sửa, mở ảnh RGB 8 bit có nền phủ kín, chọn vùng quanh một vật (có thể Feather), nhập mô tả rồi bấm **Sửa vùng chọn**. Kết quả được ghép vào layer mới với mask chụp lúc bấm nút. Tắt layer để so sánh, hoặc Undo để bỏ kết quả.
6. Trong **Tạo ảnh**, chọn tỉ lệ **Tự động**, **Vuông**, **Dọc**, **Ngang** hoặc **Theo canvas đang mở**. Nếu ảnh trả về khác tỉ lệ đã chọn, panel cắt giữa ảnh, không kéo méo. Kết quả có thể mở thành tài liệu riêng hoặc đặt dưới dạng **Smart Object** nhúng vào tài liệu đang mở lúc bấm tạo. Nếu không đặt được, panel giữ ảnh đã tạo trong tài liệu riêng. Dùng **Save As** để lưu. **Hủy** dừng việc chờ ảnh và yêu cầu helper dừng tiến trình Codex; không bảo đảm hoàn lại hạn mức đã sử dụng.

Helper và panel trao đổi yêu cầu qua phiên riêng bên trong thư mục cục bộ cố định.
Helper chỉ xóa phiên của mình khi dừng, không xóa thư mục đã được Photoshop cấp quyền.
Panel chỉ truy cập thư mục bạn chọn; không cần quyền HTTP nội bộ.
Panel hiện chỉ dùng GPT Image qua Codex. **Style Preset** thêm chỉ dẫn phong
cách vào yêu cầu mà không sửa nội dung trong ô mô tả. Chọn **Tùy chỉnh** để
lưu preset riêng trên máy; preset tích hợp chỉ là bản nháp để thử chất lượng.
**Model GPT** và **Effort** điều khiển lượt Codex, không đổi model tạo ảnh
GPT Image hay chất lượng PNG. Panel lấy danh sách và mức effort từ phiên
Codex đang kết nối, rồi lưu lựa chọn cho lần mở tiếp theo.
Trong **+ Tham chiếu**, chọn **Từ layer đang chọn** để chụp một hay nhiều
layer từ bảng Layers, **Từ tài liệu đang mở** để chụp ảnh tổng hợp, hoặc
**Chọn tệp…** để chọn nhiều ảnh PNG/JPG (tối đa 4 ảnh,
8 MB mỗi ảnh). Dùng mũi tên trên thẻ để đổi thứ tự và chọn vai trò cho
từng ảnh: **Sản phẩm / Nhân vật**, **Bố cục**, **Màu & ánh sáng**,
**Phong cách** hoặc **Tham chiếu chung**. Số trên thẻ là thứ tự để gọi
trong prompt, ví dụ “lấy màu từ ảnh tham chiếu 1”. Khi sửa vùng chọn, vùng cắt Photoshop là ảnh gốc
cần chỉnh; các ảnh tham chiếu chỉ hướng dẫn kết quả. Ảnh chỉ được gửi đến
Codex khi chạy tác vụ; gỡ khỏi panel không xóa tệp gốc.

Để dùng **profile nhân vật**, đặt ảnh PNG/JPG theo tên nhân vật (ví dụ
`Tu sĩ An.png`), rồi chọn **+ Tham chiếu → Chọn thư mục profile…**.
Gõ `@Tu` trong ô mô tả và chọn đúng ảnh trong danh sách gợi ý. Profile
được thêm vào danh sách tham chiếu với vai trò **Sản phẩm / Nhân vật**
và dùng chung giới hạn 4 ảnh; gỡ thẻ nếu không muốn gửi profile. Panel
nhớ thư mục cho lần mở sau; chọn lại thư mục để cập nhật danh sách.
Ảnh sửa được gửi đến Codex dưới dạng crop có ngữ cảnh. **Bản đồ vùng chọn**
(mặc định bật) gửi thêm ảnh đen trắng cùng khung để model nhận ra vùng chỉnh,
kể cả vùng rời nhau. Đây là chỉ dẫn vị trí, không phải mask ghép:
mask gốc vẫn ở lại Photoshop và bảo vệ phần ngoài vùng chọn. Có thể tắt
bản đồ để dùng cách chỉ dẫn bằng tâm vùng chọn như trước. Bản đồ, vai trò
tham chiếu và lựa chọn tỉ lệ cần Connector cùng bản với panel; sau khi
cập nhật, dừng rồi mở lại Connector.
Vùng cắt ngang hoặc dọc được đệm thành hình vuông khi gửi, rồi bỏ đệm khi
ghép vào Photoshop. Bản thử không xử lý vùng chọn lớn hơn 4096 px mỗi cạnh
hoặc ảnh trả về không vuông. **Hòa mép** mặc định bật khi sửa vùng chọn:
cân nhẹ màu theo dải biên và làm mềm về phía trong mask, không mở rộng
vùng chỉnh. Có thể tắt khi cần mép cứng hoặc muốn giữ nguyên màu GPT
trả về. Model vẫn có thể thay đổi hình học bên trong mask.

## Kiểm chứng

- Codex App Server 0.177.3 + ChatGPT Plus: đã nhận hai PNG đúng lượt,
  không dùng API key. Kiểm tra trực quan: chỉ cốc bên trái chuyển xanh.
- Helper: đã đọc phiên ChatGPT Plus thật qua cơ chế trao đổi tệp, kể cả sau
  khi khởi động lại với cùng thư mục cố định trên macOS.
- Panel: cần kiểm chứng quyền thư mục đã lưu khi đóng mở Photoshop.
- Launcher: đã thử khởi động nền, mở lại không tạo bản thứ hai và dừng trên
  macOS. Bộ cài Windows và gói CCX cần kiểm thử cài đặt trên máy Windows thật.
