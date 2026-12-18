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

Trên Windows đã có **Photoshop 25+** và quyền Administrator, giải
nén `TTPQ-AI-Studio-Windows.zip` rồi nhấp đúp **Setup TTPQ AI Studio.cmd**.
Bộ cài tải Node/npm riêng cho ứng dụng, chuẩn bị Codex, giải nén panel vào
`%CommonProgramFiles%\Adobe\UXP\Plugins\External` (qua `install-plugin.ps1`,
không dùng Creative Cloud vì nó báo "Compatible app required" trên một số máy)
và chạy Connector. Không cần cài Node toàn hệ thống hay dùng UXP
Developer Tool. Kết nối Internet cần cho lần cài. Bộ cài nhắc tắt Photoshop
và Windows hỏi quyền Administrator: chọn Yes. Mở panel Photoshop: panel tự tìm Connector, rồi đăng nhập
ChatGPT trong **Cài đặt** (xem mục *Đăng nhập và Connector* bên dưới).
Shortcut **TTPQ Connector** trên Desktop dùng để mở lại Connector; panel
cũng có nút **Mở Connector** khi Connector chưa chạy.

### Đóng gói và phát hành

```sh
node build.mjs             # dist/TTPQ AI Studio.ccx
node build.mjs --windows   # thêm dist/TTPQ-AI-Studio-Windows.zip
node build.mjs --macos     # thêm dist/TTPQ-AI-Studio-macOS.zip
node build.mjs --release   # cả hai ZIP + dist/release.json
```

Script nén `plugin/` thành `.ccx` và kiểm tra manifest, file `main`, mọi
`require`/`import`/`<script src>`. Gói cài lấy file trong `windows/` hoặc
`macos/` (bộ cài, bộ gỡ, `README.txt` cho người dùng), file `.ccx` và
`payload/` (Connector + `version.json` sinh từ `plugin/manifest.json`).

Quy trình phát hành:
1. Tăng `version` trong `plugin/manifest.json` và thêm mục `## x.y.z` vào
   `CHANGELOG.md` (thành ghi chú hiện trong panel). Nếu plugin cần Connector
   mới, tăng `minConnectorVersion` trong `plugin/panel.js`.
2. Commit và `git push`.
3. `node build.mjs --publish`: build, kiểm tra mọi thay đổi đã được commit và
   push, rồi dùng `gh` tạo release `vX.Y.Z` (Latest) trên `hatbuiinho/inpaint-kit`
   với hai ZIP và `release.json`. Thêm `--replace` để tải lại file lên release đã có.
   Lần đầu: `brew install gh` rồi `gh auth login --web`.

Connector đã cài đọc `releases/latest/download/release.json` tối đa 1 lần/ngày.
Khi người dùng bấm **Cập nhật**, Connector tải ZIP của hệ điều hành, kiểm SHA-256,
sao lưu bản đang dùng vào `backup/`, chép Connector mới, cài `.ccx` qua trình cài
plugin của Adobe (nếu không được thì để file `.ccx` trong Downloads), rồi tự khởi
động lại. **Quay lại** đổi chỗ bản đang dùng với bản sao lưu. Connector chạy từ
mã nguồn (không có `install.json`) không tự cập nhật.

Bộ cài macOS chưa ký/notarize: người dùng mở bằng chuột phải → Open lần đầu.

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

   (Thay `0.177.3` bằng bản trong `codex.json` nếu đã cập nhật Codex từ panel.)

3. Mở panel **TTPQ AI Studio**. Panel tự mở thư mục cố định `~/TTPQ AI Studio Connection` (quyền `fullAccess` trong manifest). Chỉ khi không tìm thấy, header hiện **Kết nối** để chọn thư mục đó bằng tay, không chọn thư mục `session-…` bên trong.
4. Khi mở lại Photoshop hoặc khởi động lại helper, panel tự tìm phiên mới. Nếu Connector chưa chạy, bấm **Mở Connector** trên header hoặc ở dòng trạng thái.
5. Khoanh phần ảnh cần sửa, nhập thay đổi mong muốn rồi bấm **Sửa vùng chọn**. Kết quả nằm trên layer mới với mask lấy từ vùng chọn. Tắt layer để so sánh, hoặc Undo để bỏ kết quả.

   Để điền theo cảnh xung quanh hoặc tạo thêm nội dung, chọn tác vụ nhanh **Generative fill** rồi bấm nút chạy. Có thể để trống mô tả để plugin điền theo ngữ cảnh. Bấm lại tác vụ nhanh để quay về **Sửa vùng chọn**.

   Để mở rộng cảnh, tăng kích thước canvas, rồi chọn phần mới và một dải nhỏ sát mép ảnh để nối cảnh. Phần mới có thể là nền trắng, nền màu hoặc trong suốt.

   Để **đổi nhân vật**, khoanh người cần thay, bật **⇄ Nhân vật**, chọn nhân vật trong danh sách rồi viết tự do, ví dụ `thay người bên trái bằng @Lan, cho cười nhẹ`. Vùng chọn có một người thì chỉ cần `@Lan`. Khi chế độ này bật, panel luôn thêm chỉ dẫn kỹ thuật để giữ nhận dạng theo profile và giữ tư thế, ánh sáng, phong cách theo ảnh gốc. Gõ câu dạng "thay … bằng @tên" thì chế độ tự bật; bấm lại nút để tắt. Gõ `@` để hiện danh sách (gõ tên để lọc, không cần dấu; Enter lấy mục đầu; nhân vật vừa dùng đứng trước). Trang phục gốc được giữ, trừ khi câu ghi thêm "cả trang phục". Có thể thay nhiều người trong một câu. Cuối danh sách có nút lấy ảnh từ máy, từ layer đang chọn hoặc đổi thư mục.

   **Tùy chọn sửa vùng chọn** (mục ẩn trong panel):
   - **Khớp màu nền**: GPT Image vẽ lại cả vùng cắt nên thường lệch màu. Panel đo độ lệch ở phần nền *ngoài* vùng chọn (phần model lẽ ra phải giữ nguyên), dựng tone curve 3 vùng shadow/mid/highlight cho từng kênh cộng một trường bù ánh sáng mượt, rồi áp lên **toàn bộ** kết quả, kể cả bên trong vùng chọn.
   - **Căn lệch ảnh trả về**: dò và bù lệch vị trí/zoom của ảnh trả về trước khi ghép. Nếu ảnh không khớp khung, panel báo nên chạy lại.
   - **Khớp độ nét**: ảnh model trả về nhỏ hơn vùng cắt thì phải phóng to nên mềm hơn nền. Panel so độ nét của nền ở hai ảnh, ưu tiên phần sát vùng chọn, rồi làm nét phần sửa (hoặc làm mềm, nếu kết quả nét hơn). Bù tốt đến khoảng 2×; chi tiết model không vẽ thì không tạo lại được.
   - **Khớp grain**: thêm hạt nhiễu để vùng sửa không bị "mịn nhựa" so với ảnh gốc.
   - **Hòa mép**: làm mềm mask phía trong mép vùng chọn.
   - **Ngữ cảnh**: phần ảnh gửi thêm quanh vùng chọn (20–150%, tự giảm, nhưng không dưới 20%, khi vùng cắt vượt quá canvas hoặc lớn hơn cỡ ảnh model trả về). Rộng hơn giúp model bắt ánh sáng tốt hơn nhưng phần sửa có ít điểm ảnh hơn.
   - **Mở rộng / thu mask**: ±px trước khi gửi, không đổi vùng chọn trong Photoshop.
   - **Số biến thể**: chạy nhiều lượt cùng lúc (trong giới hạn bên dưới), gom vào group `InpaintKit · Biến thể`.
   - **Hòa màu lại layer đang chọn**: thêm Curves `InpaintKit · Khớp màu` clip vào layer kết quả. Chỉnh sửa được và không phá ảnh. Chỉ dùng được với layer có mask tạo từ bản 0.3.0 trở lên, vì layer phải còn pixel ngoài mask để đo màu.

   Layer kết quả giữ toàn bộ vùng cắt đã chỉnh màu, chỉ mask che bớt, nên có thể vẽ mask rộng thêm mà không lộ mép. Mỗi lần sửa, vùng chọn được lưu vào channel `TTPQ · Vùng chọn gần nhất`; nút **↺ Vùng chọn cũ** nạp lại vùng chọn đó. Mục **Gần đây** lưu 8 mô tả gần nhất để dùng lại.
6. Trong **Tạo ảnh**, chọn tỉ lệ **Tự động**, **Vuông**, **Dọc**, **Ngang** hoặc **Theo canvas đang mở**. Nếu ảnh trả về khác tỉ lệ đã chọn, panel cắt giữa ảnh, không kéo méo. Kết quả có thể mở thành tài liệu riêng hoặc đặt dưới dạng **Smart Object** nhúng vào tài liệu đang mở lúc bấm tạo. Nếu không đặt được, panel giữ ảnh đã tạo trong tài liệu riêng. Dùng **Save As** để lưu. **Hủy** dừng việc chờ ảnh và yêu cầu helper dừng tiến trình Codex; không bảo đảm hoàn lại hạn mức đã sử dụng.

## Cài đặt được lưu ở đâu

Panel lưu cài đặt trong kho riêng của Photoshop và giữ một bản sao ở `~/TTPQ AI Studio Connection/settings.json` (có cả Style Preset tự tạo và Prompt gần đây). Khi kho đó bị trống, ví dụ sau khi cài lại plugin hoặc lên phiên bản Photoshop mới, panel tự lấy lại từ bản sao. Muốn chuyển sang máy khác thì chép file này vào cùng thư mục trước khi mở panel lần đầu. File không chứa mật khẩu hay token đăng nhập. Với plugin cũ hơn 0.12.4 chưa có bản sao, Connector tự đọc kho của Photoshop để lập bản đầu tiên. Phần đọc và ghi nằm ở `plugin/settings-file.js` và `plugin-storage.mjs`.

## ✨ Tối ưu prompt

Gõ ý muốn ngắn (ví dụ "cho áo đẹp hơn") rồi bấm **✨ Tối ưu prompt** cạnh ô mô tả. Codex xem vùng chọn và ảnh tham chiếu, viết lại thành tối đa ba dòng và đặt vào ô: **Làm** (sửa gì, ở đâu, thành thế nào), **Giữ** (chi tiết dễ bị sửa nhầm), **Tránh** (lỗi dễ gặp); chưa có ảnh nào được tạo. Xem, sửa nếu cần rồi bấm chạy với model bất kỳ.

- Dòng dưới ô ghi Codex đã hiểu thế nào khi ý còn mơ hồ, hoặc báo khi không thấy vật được nhắc tới. **↩ Câu gốc** đổi qua lại giữa câu đã gõ và bản tối ưu.
- Thường mất 5–15 giây, đôi khi lâu hơn; bấm **Dừng** để bỏ. Mỗi lần dùng một ít hạn mức Codex, nên cần đăng nhập ChatGPT kể cả khi tạo ảnh bằng model khác.
- Dùng được cho **Sửa vùng chọn**, **Đổi nhân vật**, **Generative fill**, **Tạo ảnh** và form **✎**. Ở Đổi nhân vật, Codex ghi thêm nét nhận dạng thấy trong ảnh profile; cần Connector cùng bản với panel.
- Phần gọi Codex và lời chỉ dẫn nằm ở `rewrite.mjs`.

## Chạy nhiều tác vụ ảnh

Bấm chạy xong, panel đọc vùng chọn rồi mở khóa ngay để chọn vùng khác hoặc tài liệu khác. Mỗi lần bấm là một ô nhỏ trong danh sách tác vụ; ảnh, mô tả, tham chiếu và cài đặt được giữ lại đúng như lúc bấm.

- Codex chạy tối đa 3 ảnh cùng lúc, ChatGPT 2 ảnh, Nano Banana và Flow mỗi bên 1 ảnh; phần còn lại xếp hàng. Danh sách nhận tối đa 8 tác vụ chưa xong.
- Ảnh xong được đặt lần lượt vào đúng tài liệu gốc, giữ nguyên tài liệu và layer bạn đang chọn. Photoshop đang bận (hộp thoại, Free Transform…) thì panel tự thử lại trong 10 phút.
- Tài liệu gốc đã đóng hoặc đổi kích thước: ảnh được giữ trong danh sách, bấm **↓** (ghép lại) hoặc **↗** (mở ảnh riêng) mà không tốn thêm lượt.
- Hai vùng chồng nhau vẫn chạy được, nhưng ảnh sau không thấy kết quả của ảnh trước.
- Đăng nhập, cập nhật, cài plugin và Codex · Photoshop chờ các tác vụ ảnh xong rồi mới chạy.
- **✎** sửa và chạy lại: đổi mô tả, chọn một hoặc nhiều model và số biến thể, rồi chạy trên đúng vùng chọn, ảnh gốc và ảnh tham chiếu lúc đầu. Mỗi model là một tác vụ riêng, tên layer ghi model để so sánh; kết quả cũ được giữ nguyên. Ảnh gửi đi là ảnh lúc đầu, không có các chỉnh sửa sau đó.
- Nút ✎ dùng được khi tác vụ còn trong danh sách (giữ 5 tác vụ xong gần nhất). Nhiều vùng rất lớn thì panel bỏ dữ liệu của tác vụ cũ nhất để tiết kiệm bộ nhớ và ẩn nút này.
- Các ô xếp theo hàng ngang. Viền và dấu ở góc cho biết trạng thái: xanh dương đang chạy, **…** đang chờ, **✓** xong, **!** nên xem lại, **✗** lỗi. Bấm một ô để xem nội dung và các nút của tác vụ đó, bấm lại để thu gọn; tác vụ lỗi tự hiện ra.
- Các nút khác của tác vụ đang xem: **↻** chạy lại, **⋯** chi tiết, **✕** hủy hoặc bỏ khỏi danh sách. Di chuột lên nút để xem tên đầy đủ.
- Đóng Photoshop sẽ mất các tác vụ chưa xong.

Connector bản cũ chạy từng ảnh một.

## Đăng nhập và Connector

Mở **Cài đặt** (hoặc bấm dòng trạng thái kết nối trên header để vào thẳng trang tài khoản của model đang dùng). Cài đặt có 4 tab: **Tài khoản**, **Tạo ảnh**, **Thư viện** và **Hệ thống**; tab nằm ngang khi panel hẹp và thành cột bên trái khi panel rộng. Dấu ✓ là đã sẵn sàng, dấu ! là cần bạn xử lý; **←** hoặc Esc để đóng. Trong **Tài khoản → Codex**:

- **Đăng nhập bằng trình duyệt**: panel mở trang đăng nhập ChatGPT; đăng nhập xong, Connector nhận phiên và panel tự kết nối. Không cần Terminal.
- **Dùng mã thiết bị**: panel hiện mã và trang `auth.openai.com/codex/device`; dùng khi trình duyệt không quay lại được Connector. Nếu trang báo chưa bật, bật *device code authorization* trong phần bảo mật của ChatGPT.
- Thẻ tài khoản hiện email, gói, hạn mức Codex 5 giờ / 7 ngày và giờ đặt lại; có **Đổi tài khoản** và **Đăng xuất**.
- Khi phiên hết hạn, dòng trạng thái có nút **Đăng nhập lại**; prompt và vùng chọn vẫn giữ nguyên.

Trong tab **Hệ thống**, **Connector & Codex** cho biết bản Codex CLI đang chạy, bản *đã kiểm chứng* với plugin và bản mới nhất trên npm (kiểm tra tối đa 1 lần/ngày). **Cập nhật** tải bản mới và chạy thử (đọc tài khoản, danh sách model, tạo luồng; không tốn lượt tạo ảnh) trước khi chuyển. Chạy thử lỗi thì giữ bản cũ. Chạy thử đạt thì Connector tự khởi động lại với bản mới; **Quay lại** đưa về bản trước. Phiên bản lưu trong `codex.json` của thư mục kết nối; phiên đăng nhập ChatGPT nằm trong `~/.codex` nên không mất khi đổi bản.

Helper và panel trao đổi yêu cầu qua phiên riêng bên trong thư mục cục bộ cố định.
Helper chỉ xóa phiên của mình khi dừng, không xóa thư mục đã được Photoshop cấp quyền.
Panel chỉ đọc thư mục kết nối; không cần quyền HTTP nội bộ. Quyền mở link chỉ dùng cho trang đăng nhập, quyền mở `.app`/`.vbs` chỉ dùng cho nút Mở Connector.
Panel hiện chỉ dùng GPT Image qua Codex. **Style Preset** thêm chỉ dẫn phong
cách vào yêu cầu mà không sửa nội dung trong ô mô tả. Chọn **Tùy chỉnh** để
lưu preset riêng trên máy; preset tích hợp chỉ là bản nháp để thử chất lượng.
**Model GPT** và **Effort** điều khiển lượt Codex, không đổi model tạo ảnh
GPT Image hay chất lượng PNG. Panel lấy danh sách và mức effort từ phiên
Codex đang kết nối, rồi lưu lựa chọn cho lần mở tiếp theo. Model chọn trong
**Cài đặt**; mức chọn bằng nút cạnh thời gian ước tính, ngay trên nút chạy.
Khi panel hẹp, model, số biến thể và mức gộp thành một hàng nút (ví dụ
**Flow ▾ ×1 ▾ 2K ▾**); bấm nút nào thì các lựa chọn của nút đó hiện bên dưới.
Nút **↻ ▾** cạnh ô mô tả mở các prompt gần đây.
Nút mức đổi theo model ảnh: effort của Codex, mức trả lời của ChatGPT, cỡ ảnh
của Flow (Nano Banana không có mức). Mỗi bên nhớ mức riêng; form **✎** dùng
mức đang chọn ở đây.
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
`Tu sĩ An.png`), rồi chọn thư mục trong **Cài đặt → Thư viện → Chọn thư mục profile…** hoặc
nút **Thư mục…** ở cuối danh sách `@`.
Gõ `@Tu` trong ô mô tả và chọn đúng ảnh trong danh sách gợi ý, hoặc gõ đủ tên. Profile
được thêm vào danh sách tham chiếu với vai trò **Sản phẩm / Nhân vật**
và dùng chung giới hạn 4 ảnh; xóa tên khỏi mô tả thì profile không được gửi nữa. Panel
nhớ thư mục cho lần mở sau. Ảnh mới thêm vào thư mục tự hiện khi gõ `@`.
Ảnh sửa được gửi đến Codex dưới dạng crop có ngữ cảnh. **Bản đồ vùng chọn**
(mặc định bật) gửi thêm ảnh đen trắng cùng khung để model nhận ra vùng chỉnh,
kể cả vùng rời nhau. Đây là chỉ dẫn vị trí, không phải mask ghép:
mask gốc vẫn ở lại Photoshop và bảo vệ phần ngoài vùng chọn. Có thể tắt
bản đồ để dùng cách chỉ dẫn bằng tâm vùng chọn như trước. Bản đồ, vai trò
tham chiếu và lựa chọn tỉ lệ cần Connector cùng bản với panel; sau khi
cập nhật, dừng rồi mở lại Connector.
Vùng cắt ngang hoặc dọc được đệm thành hình vuông khi gửi, rồi bỏ đệm khi
ghép vào Photoshop. Ảnh gửi đi được thu nhỏ còn tối đa 1024 px mỗi cạnh nếu
cần (2048 px với Flow 2K; thử 6 lượt ngày 18/12/2026 thì Flow 2K vẽ nét hơn rõ, còn Codex vẫn trả 1254 px và không nét hơn); kết quả được phóng về kích thước vùng cắt gốc và ghép bằng mask gốc.
Plugin không ghép ảnh trả về không vuông. **Hòa mép** mặc định bật khi sửa vùng chọn:
cân nhẹ màu theo dải biên và làm mềm về phía trong mask, không mở rộng
vùng chỉnh. Có thể tắt khi cần mép cứng hoặc muốn giữ nguyên màu GPT
trả về. Model vẫn có thể thay đổi hình học bên trong mask.

## Nano Banana 3 qua tài khoản Google

Ngay trên nút chạy có mục **Model**: **ChatGPT** (GPT Image qua trang ChatGPT, xem mục *ChatGPT web*), **Codex** (GPT Image qua Codex, trước đây tên là GPT), **NB3** (Nano Banana 3 qua Antigravity) và **Flow** (Nano Banana 3 qua Google Flow, xem mục sau). Nano Banana 3 chạy qua Antigravity CLI (`agy`) chính thức của Google, dùng tài khoản Google cá nhân đã đăng nhập trên máy, không cần API key.

1. Trong panel, mở **Cài đặt → Tài khoản → NB3**, bấm **Kiểm tra**. Nếu máy chưa có Antigravity CLI, bấm **Cài Antigravity CLI**: Connector chạy script cài chính thức của Google cho riêng người dùng này, không cần quyền Administrator, rồi mở bước đăng nhập.
2. Đăng nhập Google. Nếu máy đã có CLI, bấm **Đăng nhập Google** hoặc chạy `agy login`.
3. Bấm **Kiểm tra lại**, rồi chọn **NB3** ở mục Model.

- Connector chỉ gọi `agy` ở chế độ headless, không đọc hay lưu phiên đăng nhập Google. Mỗi lượt chạy chặn lệnh hệ thống, duyệt web và MCP; xong thì xóa phiên và ảnh tạm của lượt đó.
- Antigravity tự chọn model ảnh và trả ảnh khoảng 1K, chưa chọn được 2K/4K. Google có thể giới hạn riêng số lượt tạo ảnh mà không hiện trong hạn mức.
- Mỗi người dùng tài khoản của chính mình. Theo Google, Nano Banana 3 trong Antigravity dành cho tài khoản cá nhân.
- **Công cụ** (Codex · Photoshop) vẫn dùng tài khoản ChatGPT.

## Google Flow (thử nghiệm)

Flow dùng hạn mức tạo ảnh của gói Google AI, tách khỏi hạn mức của Antigravity. Connector thao tác trang Flow trong một cửa sổ Chrome riêng, do bạn tự đăng nhập.

Cần Google Chrome 144 trở lên. Trong **Cài đặt → Tài khoản → Flow**, làm lần lượt:

1. **1 · Đăng nhập**: mở cửa sổ Chrome riêng để bạn đăng nhập Google; trong lúc đó Connector không kết nối vào cửa sổ. Lần đầu Connector tải thêm thư viện `playwright-core` từ npm (khoảng 14 MB).
2. **2 · Cho phép**: mở trang hướng dẫn trong cửa sổ đó. Bấm **Sao chép**, dán `chrome://inspect/#remote-debugging` vào tab mới (Chrome không cho phần mềm tự mở địa chỉ này), rồi đánh dấu **Allow remote debugging for this browser instance**. Chỉ bật ở cửa sổ có tab **★ CỬA SỔ CHROME CỦA TTPQ**, không bật ở Chrome dùng hằng ngày.
3. **3 · Kết nối**: Chrome hỏi, bấm **Allow**. Connector giữ kết nối này; Chrome sẽ hỏi lại khi mở lại Connector hoặc cửa sổ Flow.

Sau đó chọn **Flow** ở mục Model. Bấm nút mức cạnh thời gian ước tính để chọn cỡ ảnh: **⚡ 1K** (Thinking Low, nhanh nhất), **1K** hoặc **2K** (Thinking Medium). Chọn 2–4 biến thể thì Flow tạo cùng lúc trong một lượt.

Connector làm việc trong một tab riêng có dải chữ **TTPQ đang dùng tab này**; bạn vẫn dùng Flow ở tab khác được. Mỗi tác vụ bắt đầu bằng việc đưa tab đó về màn sẵn sàng: mở lại dự án, tắt chế độ Agent, đóng thông báo, xóa nội dung cũ. Trước khi bấm tạo mà có gì không đúng, Connector tự làm lại tối đa 3 lần, chưa tốn lượt nào. Đã bấm tạo thì không bao giờ bấm lại.

Khi Flow hoặc Chrome cần bạn (bấm **Allow**, xác minh, xác nhận quyền dùng ảnh ở lần gửi đầu), tác vụ hiện **⏸ Chờ bạn…** và tự chạy tiếp khi bạn làm xong, chờ tối đa 10 phút (nút Allow: 3 phút). Riêng khi tài khoản Google bị đăng xuất thì cần đăng nhập rồi chạy lại.

- **Rủi ro:** tự động hóa trang Flow có thể trái điều khoản của Google và khiến tài khoản bị hạn chế. Cân nhắc trước khi dùng tài khoản quan trọng.
- Google có thể đóng watermark nhìn thấy được tùy khu vực và gói. TTPQ giữ nguyên ảnh Flow trả về.
- Connector chỉ bấm tạo khi Flow báo lượt đó tốn **0 credit**, mỗi lần một tác vụ. Gặp yêu cầu xác minh thì đưa cửa sổ lên và chờ bạn tự xử lý.
- Để cửa sổ Chrome đó mở và không thao tác trong đó khi đang tạo ảnh. Nếu đã đóng, lượt sau tự mở lại.
- Ảnh gửi đi và ảnh kết quả nằm trong dự án `TTPQ AI Studio` trên Flow; xóa ở đó khi không cần.
- Hủy một lượt đã bấm tạo không bảo đảm hoàn lại hạn mức.
- Phiên đăng nhập nằm trong profile Chrome tại `~/.ttpq-flow`, không nằm trong thư mục kết nối. Trình gỡ cài đặt không xóa thư mục này; đóng cửa sổ Flow rồi tự xóa nếu không dùng nữa.
- Flow đổi giao diện thì tính năng này có thể ngừng chạy cho tới khi TTPQ cập nhật.

Cách thao tác trang Flow được phỏng theo [flow-mcp](https://github.com/GTAI-1/flow-mcp) (giấy phép ISC, Copyright (c) 2026 GTAI-1); toàn văn giấy phép nằm ở đầu `flow.mjs`.

## ChatGPT web (thử nghiệm)

Tạo ảnh bằng một đoạn chat trên trang ChatGPT, trong cùng cửa sổ Chrome riêng với Google Flow. Cần Google Chrome 144 trở lên. Trong **Cài đặt → Tài khoản → ChatGPT**:

1. **1 · Đăng nhập**: tự đăng nhập ChatGPT trong cửa sổ Chrome vừa mở.
2. **2 · Cho phép**: giống bước 2 của Google Flow; bỏ qua nếu đã làm cho Flow.
3. **3 · Kết nối**: Chrome hỏi thì bấm **Allow**.

Sau đó chọn **ChatGPT** ở mục Model.

- **Rủi ro:** điều khoản của OpenAI cấm lấy kết quả ChatGPT bằng cách tự động. Tài khoản có thể bị hạn chế, kể cả phần Codex nếu dùng cùng tài khoản.
- Mỗi ảnh là một đoạn chat mới và nằm trong lịch sử ChatGPT; xóa ở đó khi không cần. Tối đa 2 ảnh chạy cùng lúc, mỗi ảnh một tab riêng; đoạn chat bạn tự mở trong cửa sổ đó không bị đụng tới.
- **Mức trả lời** chọn bằng nút mức cạnh thời gian ước tính ở màn hình chính: **Instant** (mặc định, nhanh nhất), các mức suy nghĩ lâu hơn mà tài khoản có, hoặc **Theo cửa sổ Chrome**. Danh sách được đọc khi bấm **3 · Kết nối**. ChatGPT nhớ mức này cho cả tài khoản, nên các đoạn chat mới của bạn cũng theo mức vừa chọn.
- Để cửa sổ Chrome mở và không thao tác trong các tab ChatGPT do Connector mở khi đang tạo ảnh. Gặp yêu cầu xác minh thì Connector dừng và đưa cửa sổ lên để bạn tự xử lý.
- ChatGPT đổi giao diện thì tính năng này có thể ngừng chạy cho tới khi TTPQ cập nhật.

## Cập nhật plugin khi Photoshop đang mở

Photoshop chỉ nạp plugin lúc khởi động. Sau khi cập nhật, panel hiện nút
**Khởi động lại Photoshop**: Connector (`photoshop.mjs`, `updater.mjs`) gửi lệnh
Quit như trong menu, chờ Photoshop tắt (tối đa 3 phút), cài plugin rồi mở lại.
macOS còn cài thử ngay khi Photoshop đang mở và kiểm tra lại lúc tắt. Nếu người
dùng tự tắt, Connector cài rồi gửi thông báo hệ điều hành. Trạng thái nằm trong
`plugin-install.json` ở thư mục kết nối.

## Tab Công cụ và Codex · Photoshop

Tab **Công cụ** gom các tool thuần Photoshop (không gọi Codex): chuyển sang RGB
8 bit, chép ảnh, nạp vùng chọn cũ, hòa màu lại layer. "Sửa vùng chọn" và "Hòa
màu lại" cần RGB 8 bit; gặp chế độ khác, panel hỏi rồi chuyển như Image → Mode
(`plugin/ps-tools.js`, có tùy chọn tự chuyển).

**Chuyển sang CMYK** dùng `doc.convertProfile` với profile và rendering intent
đã chọn, thành một bước History. Trước khi chuyển, panel nhân bản ảnh (gộp
phẳng, thu về tối đa 1200 px), chuyển bản sao sang CMYK rồi về lại RGB và so
ΔE (CIE76) từng điểm với bản gốc để báo phần ảnh đổi màu (ΔE ≥ 6 và ≥ 15);
"Chọn vùng đổi màu" phóng lưới đó lên cỡ ảnh và đặt bằng `imaging.putSelection`.
Profile nhà in (.icc) phải được cài vào hệ điều hành để Photoshop nhận tên.

**Codex · Photoshop**: yêu cầu gõ trong tab Công cụ được gửi tới Connector
(`ps-agent.mjs`). Connector mở Codex app-server với `experimentalApi` và khai báo
các thao tác Photoshop làm `dynamicTools`. Mỗi lần Codex gọi một thao tác
(`item/tool/call`), Connector ghi `tool-<n>.json` vào thư mục job; panel chạy nó
trong Photoshop (`runTool` trong `plugin/ps-tools.js`, mỗi thao tác một bước
History) rồi trả `tool-<n>.result.json`. Khi bật "Xem kế hoạch trước khi làm",
lượt đầu chỉ được dùng thao tác đọc và trả kế hoạch (`plan.json`); panel ghi
`decision` khi người dùng duyệt. Codex chạy với sandbox `read-only` và chỉ có
các thao tác định sẵn, không chạy được code tùy ý trong Photoshop.

## Kiểm chứng

- Codex App Server 0.177.3 + ChatGPT Plus: đã nhận hai PNG đúng lượt,
  không dùng API key. Kiểm tra trực quan: chỉ cốc bên trái chuyển xanh.
- Helper: đã đọc phiên ChatGPT Plus thật qua cơ chế trao đổi tệp, kể cả sau
  khi khởi động lại với cùng thư mục cố định trên macOS.
- Panel: cần kiểm chứng quyền thư mục đã lưu khi đóng mở Photoshop.
- Launcher: đã thử khởi động nền, mở lại không tạo bản thứ hai và dừng trên
  macOS. Bộ cài Windows và gói CCX cần kiểm thử cài đặt trên máy Windows thật.
