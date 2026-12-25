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
   - **Ngữ cảnh**: phần ảnh gửi thêm quanh vùng chọn, tính theo cạnh dài và bằng nhau ở bốn phía (5–150%, tự giảm, thường không dưới 20%, khi vùng cắt vượt quá canvas hoặc nhiều điểm ảnh hơn ảnh model trả về). Panel ghi mức dùng thật, ví dụ "50% → dùng 20%". Đặt dưới 20% thì dùng đúng mức đó: vùng rất lớn nét hơn một chút nhưng dễ lệch màu ở mép, vùng nhỏ thì không lợi gì. Rộng hơn giúp model bắt ánh sáng tốt hơn nhưng phần sửa có ít điểm ảnh hơn.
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

## Upscale

Bấm **⤢ Upscale** rồi chạy để vẽ lại một vùng lớn cho nét hơn (không chọn vùng thì làm cả ảnh). Dùng được với Codex, ChatGPT và Flow.

- **Tiết kiệm** dùng tối đa 4 ô, **Nét nhất** tối đa 9 ô. Panel chọn số ô ít nhất mà vẫn đủ nét, và ghi số lượt ảnh ngay trên hai nút, dòng bên dưới và nút chạy.
- Panel chia vùng thành các ô chồng mép, gửi cùng lúc, căn từng ô theo ảnh gốc, giữ mảng màu của ảnh gốc rồi nối ở chỗ các ô giống nhau nhất. Kết quả là một layer `InpaintKit · Upscale` có mask. Mỗi ô tốn một lượt ảnh.
- Mỗi ô có kèm ảnh thu nhỏ toàn vùng, trừ khi đã đính đủ 4 ảnh tham chiếu. Ô mô tả là ghi chú thêm, không bắt buộc.
- Vùng đã vừa một ảnh của model thì chia ô không lợi. Panel đề nghị tạo bản sao phóng to (gộp layer) để chạy trên đó; file gốc không đổi.
- Mỗi ô được so từng phần với ảnh gốc. Chỗ nhỏ bị vẽ lệch thì giữ ảnh gốc ở đó; lệch nhiều thì panel không ghép và bạn bấm ↻ để chạy lại riêng ô đó.
- Vùng tối đa khoảng 50 triệu điểm ảnh, ví dụ 8600×5800 px. Vùng quá lớn so với số ô thì mỗi ô vẫn phải phóng; panel ghi mức phóng trước khi chạy.
- Model trả ô sai tỉ lệ (Codex hay làm vậy với ô dài) thì panel tự đo và căn lại theo ảnh gốc. Ô nào lỗi hoặc vẽ khác hẳn thì bấm **↻** để chỉ chạy lại ô đó. Mặt nhỏ, chữ và hoa văn đều vẫn có thể bị vẽ khác: xem lại, xóa bớt trên mask hoặc giảm Opacity.
- Với Flow, chỗ nối né dấu ngôi sao, nhưng góc dưới phải của cả vùng vẫn có thể dính.

## Chạy nhiều tác vụ ảnh

Bấm chạy xong, panel đọc vùng chọn rồi mở khóa ngay để chọn vùng khác hoặc tài liệu khác. Mỗi lần bấm là một ô nhỏ trong danh sách tác vụ; ảnh, mô tả, tham chiếu và cài đặt được giữ lại đúng như lúc bấm.

- Codex, ChatGPT và Flow chạy tối đa 4 ảnh cùng lúc mỗi bên, Nano Banana 1 ảnh; phần còn lại xếp hàng. Danh sách nhận tối đa 8 tác vụ chưa xong.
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
Vùng cắt giữ hình dạng của vùng chọn thay vì luôn là hình vuông, nên vùng dài nét hơn:
- **Codex, ChatGPT**: từ 1:3 đến 3:1; vùng gần vuông vẫn gửi vuông. Vùng dài hơn được nới về 3:1.
- **Flow**: tỉ lệ gần nhất trong 1:1, 5:4, 4:3, 3:2, 16:9, 21:9, 4:1, 8:1. Vùng dọc còn gửi vuông vì chưa thử. Cần Connector cùng bản với panel; bản cũ thì Flow vẫn gửi vuông.
- **Antigravity**: luôn vuông.

Panel nới bằng ảnh thật quanh vùng chọn trước, chỉ đệm màu phẳng khi canvas không đủ, rồi bỏ đệm khi
ghép vào Photoshop. Chạy lại bằng model khác dùng đúng ảnh đã gửi và đệm thêm nếu model đó không nhận tỉ lệ cũ.
Vùng chọn phủ chỗ Flow đóng dấu ngôi sao (góc dưới phải ảnh gửi) thì panel báo trước.
Ảnh vuông gửi đi được thu nhỏ còn tối đa 1024 px mỗi cạnh nếu
cần, ảnh dài gửi Codex và ChatGPT tối đa khoảng 1,57 triệu điểm ảnh (bằng 2048×2048 với Flow 2K; thử 6 lượt ngày 18/12/2026 thì Flow 2K vẽ nét hơn rõ, còn Codex vẫn trả 1254 px và không nét hơn); kết quả được phóng về kích thước vùng cắt gốc và ghép bằng mask gốc.
Plugin không ghép ảnh trả về sai tỉ lệ đã gửi quá 2%. **Hòa mép** mặc định bật khi sửa vùng chọn:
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
- Mỗi ảnh là một đoạn chat mới và nằm trong lịch sử ChatGPT; xóa ở đó khi không cần. Tối đa 4 ảnh chạy cùng lúc, mỗi ảnh một tab riêng; đoạn chat bạn tự mở trong cửa sổ đó không bị đụng tới.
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

## Panel InDesign: TTPQ Dàn trang

Thư mục `indesign/`. Panel đọc kịch bản song ngữ của một chương, nhờ AI chia trang đôi, rồi tạo
tài liệu InDesign có chữ, vùng vẽ và PSD tạm đã link sẵn. Cần InDesign 2025 trở lên và font Minion Pro.

1. Cần Connector 0.12.6 trở lên: cài bộ cài mới, Connector sẽ chạy ẩn mỗi khi đăng nhập máy và dùng chung
   với panel Photoshop. Khi nó chưa chạy: nút **Mở Connector**, hoặc tự mở khi bấm **Chia trang bằng AI**.
2. Tải `TTPQ-Dan-Trang.ccx` từ [GitHub Releases](https://github.com/hatbuiinho/inpaint-kit/releases), mở bằng
   Creative Cloud để cài, rồi chọn **Plug-Ins → TTPQ Dàn trang** trong InDesign. Nếu trước đó chạy bản phát triển
   qua UXP Developer Tools, bấm **Unload** ở đó trước khi dùng bản CCX.
   Để cập nhật, vào **Cài đặt → Cập nhật**. Nếu Adobe không tự cài được, chọn **Mở bộ cài .ccx**.
   Lưu tài liệu rồi mở lại InDesign nếu panel yêu cầu; Connector không tự đóng InDesign.
3. Chọn hai file `.txt` (Việt, Anh): dòng đầu là tiêu đề, mỗi dòng sau là một đoạn, lời thoại bắt đầu
   bằng `-`. Hai file phải khớp từng đoạn.
   Chỉ có bản tiếng Việt thì bấm **Dịch sang tiếng Anh bằng AI**: panel tạo `<tên>.en.txt` cạnh file tiếng
   Việt, không ghi đè file có sẵn. Các chương đã có đủ hai bản trong cùng thư mục (`*.vi.txt`, `*.en.txt`)
   được dùng làm mẫu tên riêng, xưng hô và giọng văn. Nên đọc lại bản dịch trước khi chia trang.
4. Điền số tập và số chương. Panel tự tạo mã: tập 54 chương 1 là `T54_C1`, hình là `T54_C1.01`,
   `T54_C1.02`… theo thứ tự trang. Chương đã dàn với mã cũ (`T53_B`) vẫn mở được và đổi sang mã mới khi Dàn lại. Tên file kịch bản có số chương thì ô Chương tự điền.
5. Không bắt buộc: ở dòng **TẬP**, chọn kịch bản tiếng Việt của cả tập, là thư mục có mỗi chương một file
   `chuongN.vi.txt` hoặc một file `.txt` chung. AI đọc để hiểu mạch truyện và các chi tiết lặp lại giữa các
   chương, nhưng chỉ chia trang cho chương đang làm. File của chương luôn là chuẩn; chỗ khác với bản cả tập
   được báo lại.
6. **Chương trọng điểm của tập:** để AI đề xuất, hoặc chọn Có / Không theo ý cả nhóm.
7. Bấm **Chia trang bằng AI**, chỉnh lại nếu cần, rồi bấm **Dàn trang**. Mỗi trang đôi ghi lý do AI chọn;
   trang có **Nối với chương N** thì bỏ được từng liên kết.
   Sau khi dàn, nút **Tới trang** trên mỗi thẻ hiện trang đôi đó trong InDesign.
8. Vẽ tranh ngay trong từng trang đôi sau khi dàn. Mỗi trang mở ra có một hàng nút cho bước kế tiếp (nút xanh), rồi ba tab:
   **Hình** để xem, **Prompt** cho mọi thứ đưa vào hình (prompt, nhân vật, đạo diễn, phong cách, thẻ storyboard), **Trang** cho chữ và kiểu trang.
   **Phác thô trang này** / **Phác lại trang này** vẽ riêng một trang (1 lượt); ghi chỗ muốn đổi vào ô **Muốn đổi gì khi phác lại?** trước khi bấm. Bản đẹp đã có vẫn giữ.
   Trong **Cách khác…** có **Vẽ 4 phương án** (một lượt vẽ). Cả bốn hiện kèm chữ thật của trang; **Xem lớn** mở bằng ứng dụng xem ảnh của máy. Chọn một, ghi chỗ muốn đổi, bấm **Vẽ bản đẹp** (một lượt nữa),
   rồi **Đặt vào trang**: tranh thành layer mới trong PSD, chữ ôm theo nhân vật. Mỗi lượt gửi tối đa 4 ảnh, kể cả
   sơ đồ trang. Các kiểu hai cảnh vẽ từng cảnh riêng rồi ghép. Style Preset và
   thư mục profile nhân vật chọn trong **Cài đặt › Thư viện**, dùng chung với panel Photoshop.
   Ô **Prompt hình** nhận prompt tự viết, tiếng Việt hoặc tiếng Anh; để trống thì AI tự nghĩ. **Tối ưu prompt** viết
   prompt từ nội dung trang hoặc viết rõ hơn prompt của bạn. **Xem 4 ý tưởng trước** cho sửa từng ý bằng chữ rồi mới
   vẽ. **Vẽ thẳng bản đẹp** bỏ qua bước nháp. **Xem prompt đầy đủ** mở đúng nội dung sẽ gửi đi.

   **Chính / Phụ:** nhân vật Chính gửi kèm ảnh profile; nhân vật Phụ chỉ có mô tả ngoại hình bằng chữ, dùng chung cho cả
   chương (`nhan-vat.json`), cần giống thì đổi nhân vật sau bằng panel Photoshop. Quá 4 ảnh thì giữ Đức Phật trước, rồi
   theo thứ tự trong danh sách.
   **Sửa cục bộ:** tranh đã đặt mà chỉ sai một chỗ thì mở PSD, sửa đúng vùng đó bằng panel Photoshop, lưu, rồi bấm **Cho
   chữ ôm lại theo tranh**. Chữ chỉ chạy lại ở trang có thay đổi gần chữ. PSD cần được lưu với Maximize Compatibility.
   Đặt một bản đẹp khác thì layer mới che các chỗ đã sửa.
   Nút **Sửa trong Photoshop** mở đúng PSD. Bấm ở một lỗi cụ thể thì panel TTPQ AI Studio chọn sẵn vùng, đặt đường gióng ở
   khung chữ và gáy sách, điền mô tả; bạn xem lại rồi tự bấm chạy. Panel Photoshop cần đang mở.

9. **Vẽ cả chương** (phía trên danh sách trang đôi, sau khi dàn), làm lần lượt:
   Ô **Tinh thần chương** ghi không khí chung (tối đa 300 ký tự, lưu ở `tinh-than.json` trong thư mục chương), gửi kèm mọi hình của
   chương. Prompt riêng của từng trang được ưu tiên hơn.
   1. **Đạo diễn cả chương:** AI đọc cả chương rồi giao cỡ cảnh, góc máy, ánh sáng, cảm xúc cho từng trang và báo chỗ
      lặp. Mở trang để chỉnh; trang đã chỉnh được giữ khi đạo diễn lại. Không tốn lượt vẽ.
   2. **Phác thô:** mỗi lượt vẽ phác 4 trang khác nhau, có chữ thật. Duyệt ở **Duyệt storyboard**: bấm vào thẻ để tới trang đó trong InDesign, **Mở** để cuộn tới trang đôi trong panel; trang chưa đạt thì sửa
      prompt rồi **Phác lại**. **Đặt … phác đã duyệt vào PSD** chỉ đặt các trang đã duyệt; **Đặt cả … phác vào PSD để xem** cho lật xem cả chương; bản đẹp đặt sau sẽ thay phác. PSD có
      phần đã sửa trong Photoshop thì hai nút này bỏ qua; mở trang, bấm **Đặt phác vào PSD** để phác thành layer trên cùng, các layer cũ vẫn còn. Trang then chốt dùng **4 nháp** để có 4 phương án.
   3. **Bản đẹp:** vẽ từ phác thô đã duyệt hoặc nháp đã chọn, mỗi trang một lượt. Trang có phác thô chưa duyệt không được
      chọn sẵn; trang chưa có phác hay nháp thì vẽ thẳng theo Prompt hình.
   4. **Duyệt tranh:** **Kiểm lỗi** cho AI soát mặt, tay, nhân vật so với profile, chữ và dấu lạ; trang có lỗi xếp lên đầu. AI
      không tự sửa và không xét dung mạo, oai nghi Đức Phật. Bấm **Duyệt in** từng trang, rồi **Đặt … trang đã duyệt**.

   Bấm số để thêm bớt trang. Trang lỗi vẫn được chọn sẵn để làm lại. Hình đã vẽ xong trước khi lỗi thì được dùng lại, miễn là nhóm trang, prompt và chữ chưa đổi.
   Trong lúc chạy, nếu bạn mở hộp thoại trong InDesign (Save, Place, Export…) thì panel chờ đến khi đóng rồi làm tiếp.

**Hạn mức Codex:** **Cài đặt › Tài khoản** hiện tài khoản ChatGPT, phần đã dùng của từng hạn mức và giờ đặt lại, giống panel Photoshop. Mở tab là số được đọc lại; đăng nhập và đổi tài khoản vẫn làm ở panel Photoshop.

**Tạo ảnh bằng Google Flow (thử nghiệm):** mở **Cài đặt › Tạo ảnh**, chọn **Flow** và cỡ ảnh (nên dùng 2K để in), rồi làm
3 bước Đăng nhập, Cho phép, Kết nối. Đã thiết lập ở panel Photoshop thì chỉ cần **Kiểm tra**. Nghĩ ý tưởng và viết
prompt vẫn dùng Codex, nên vẫn cần đăng nhập ChatGPT. Khi vẽ song song, Connector mở tối đa 4 tab Flow, với các dự án
“TTPQ AI Studio”, “TTPQ AI Studio 2”, “TTPQ AI Studio 3” và “TTPQ AI Studio 4”.

Có sẵn kịch bản hình ảnh của chương (file Word `T54_Chuong4_KichBanHinhAnh_Storyboard.docx`, do skill
*kich-ban-hinh-anh* viết ra) thì bấm **Storyboard…** ở phần Kịch bản:

- Panel đọc từng thẻ hình, tự khớp với đoạn trong kịch bản tiếng Việt. File của chương khác thì báo, không nhận.
- Trang viền đỏ là lỗi phải sửa, như chữ không vừa. Dòng **Gợi ý** chỉ nói về nhịp và chỗ cho hình: bấm **Giữ như vậy** nếu bạn muốn thế.
  Nhịp được xét theo cỡ hình trên trang, và theo cỡ cảnh sau khi **Đạo diễn cả chương**; cùng kiểu trang mà hình khác nhau thì không nhắc.
- Bốn kiểu trang chỉ chọn bằng tay, AI không tự chọn khi chia trang: **Hai cảnh, nhân vật lớn**, **So le ngược**, **Hai cảnh, chữ dưới** và **Nhân vật một góc**.
  Hai kiểu có nhân vật lớn có thêm mục **Nhân vật lớn ở** để chọn trang trái, trang phải (hoặc cả hai với kiểu hai cảnh); đổi xong thì dàn lại trang.
  Chữ cao quá 340 pt thì panel không tự chọn kiểu có nhân vật lớn, và gợi ý đổi nếu bạn chọn tay. Nhân vật vẽ to quá thì chữ hiện đủ,
  đè lên hình; trang báo “Thiếu chỗ cho chữ, cần phác lại” và không tự được đặt vào PSD khi chạy cả chương.
- **So le** và **Hai cảnh**: hai thẻ khác nhau trên một trang đôi, mỗi thẻ một trang, không khung: hai cảnh hòa vào một nền chung và chữ nằm trên nền đó. Chỉ hợp khi hai cảnh có quan hệ:
  trước và sau, đáp lại nhau, cùng lúc, hoặc đối chiếu. Mỗi hình chỉ được khoảng một góc trang, nên ảnh chủ ★ không ghép được và thẻ ưu tiên A bị nhắc.
  Khi chia trang, AI chỉ ra các cặp có quan hệ, panel chỉ ghép khi nhịp trang có lợi, nên nhiều chương không có trang nào ghép sẵn.
  Muốn ghép bằng tay: để lời của hai thẻ về cùng một trang đôi, mở tab **Prompt**, mục thẻ storyboard, bấm **Ghép với … thành hai cảnh** ở thẻ chưa dùng.
  Vẽ: **Vẽ cả hai cảnh** tốn 2 lượt, **Vẽ lại cảnh này** tốn 1 lượt và giữ cảnh kia; lật bản hay ghép lại theo chữ mới không tốn lượt.
  Phác thô vẽ cả hai cảnh trong một lượt; trang này không có bước đạo diễn. Đổi kiểu trang thì tranh đã vẽ được cất đi, đổi lại thì hiện ra.
- **Một cảnh rộng, chữ dưới** (bản thử, chọn tay): hình ở trên, chữ dồn xuống chân trang, chứa khoảng 70% lượng chữ của **Một cảnh rộng**.
- **Chữ trên nền tĩnh**: cho trang nhiều chữ nằm sát một trang hình cùng nơi, cùng giờ, khi lật sang trang trắng thì hụt không khí
  (đêm mưa, hồi tưởng, chia tay). Tranh chỉ là tường, trời, sương hay mặt nước, không có người. AI đánh dấu đoạn nào cần, panel chọn trang;
  muốn đặt tay thì đổi ở **Kiểu trang**. Nền được vẽ thẳng bản đẹp, sau trang hình bên cạnh, lấy màu và ánh sáng theo tranh đó. Tốn 1 lượt vẽ.
- **Chia trang bằng AI** chia theo thẻ: thẻ ưu tiên A nào cũng có hình và đủ chỗ, ảnh chủ ★ được chỗ rộng nhất. Nên chỉ để 3–4 thẻ
  ưu tiên A mỗi chương, vì cảnh nào cũng quan trọng thì không cảnh nào nổi lên. **Chia nháp** cũng chia theo thẻ, không dùng AI. Bố cục
  16:9 của thẻ được xếp lại cho trang đôi có chữ. Chọn storyboard sau khi đã chia thì cách chia trang giữ nguyên.
- Ô **Prompt hình** được điền từ khoảnh khắc, bối cảnh, tư thế, điện ảnh và mục cần tránh. Prompt bạn đã viết không bị thay.
- Trang đôi hiện đủ các mục của thẻ đang dùng. Sửa mục nào thì Prompt hình đổi theo, kể cả trước khi dàn trang; file Word
  giữ nguyên, chọn lại file thì các mục trở về như trong Word. Mục **Nối cảnh** chỉ dùng cho **Đạo diễn cả chương**.
- Thẻ chưa có trang được liệt kê ở đầu Kế hoạch trang. Trong trang đôi có **Dùng thẻ này** và **Thêm trang toàn hình cho thẻ**.

Làm nhiều chương xen kẽ: thẻ **Chương đang làm** ở đầu panel liệt kê các chương trong Nơi lưu bản dàn trang và những nơi
đã mở trước đây, kèm tiến độ và giờ lưu.

- Mỗi chương có một thư mục riêng ngay khi chia trang xong, và tự lưu sau mỗi lần chỉnh. Cần đã chọn Nơi lưu và điền số tập, số chương.
- Bấm **Mở** để chuyển chương, **Chương mới** để làm chương khác. Chương đang làm được cất vào thư mục của nó; mở lại thì còn
  nguyên trang đang xem, ý muốn, storyboard, kịch bản cả tập và phong cách.
- File InDesign còn chỗ chưa lưu thì panel hỏi trước khi chuyển. **Hiện bản cũ** liệt kê các bản nháp trước của cùng chương. **Xem thư mục** mở nơi lưu trong Finder.

Giao việc cho người khác:

- **Xuất kế hoạch:** một file nhỏ có lời truyện, cách chia trang và mô tả hình, không có tranh. Người nhận bấm
  **Nhận file kế hoạch…** ở thẻ Chương đang làm.
- **Đóng gói chương:** gom ảnh tham chiếu, profile đã dùng và tranh link từ nơi khác vào thư mục chương. Bạn tự nén hoặc chép
  thư mục đó để gửi. Người nhận giải nén, bấm **Nhận thư mục chương…** ở thẻ Chương đang làm; panel nối lại link tranh, báo thiếu font hay thiếu hình.
- Mỗi chương một người sửa tại một thời điểm. `ke-hoach.json` ghi tên tài khoản máy và giờ lưu; nếu người khác
  vừa lưu cùng thư mục, panel báo và không ghi đè.

Đổi kiểu trang, nền hay chuyển đoạn sau khi dàn thì bấm **Dàn lại trang này**: chỉ các trang đã đổi được dựng lại trong file
InDesign đang có. Thêm, bớt trang đôi hoặc đổi lời nhiều thì **Dàn lại cả chương** vào thư mục mới. Bản mới mang theo tranh đã vẽ, kể cả chỗ sửa bằng
Photoshop; trang nào đổi chữ thì có nút **Kiểm lại với chữ mới** (không tốn lượt vẽ). Sau khi dàn, panel đọc lời
truyện từ `kich-ban/` trong thư mục chương. **Chia lại** tạo kế hoạch mới và không mang tranh theo.

Không cần biết số trang khi làm từng chương: mỗi chương tạm đánh số từ trang 2. Khi đã chốt, mở
**Đánh số trang** ở cuối panel:

- **Từng chương:** mở file chương, điền trang đầu cả nhóm đã thống nhất (số chẵn), bấm **Đánh số chương đang
  mở**. Panel báo luôn trang bắt đầu của chương kế tiếp. File có chỗ chưa lưu thì người dùng tự Save.
- **Cả tập:** để các chương trong một thư mục, điền trang đầu của tập, chọn thư mục, bấm **Đánh số cả tập**.
  Panel lấy bản nháp mới nhất của mỗi chương, kiểm tra hết rồi mới ghi số trang và lưu.

Đầu panel có trạng thái Connector và hai ô **Model**, **Effort** của Codex, lấy theo tài khoản đang đăng
nhập. **Tự động** dùng model mặc định với effort Medium. Nút **Dừng** dừng Connector; nó dùng chung với panel Photoshop nên panel hỏi
lại khi còn việc đang chạy. Đăng nhập ChatGPT vẫn làm trong panel Photoshop.

Mỗi lần dàn tạo một thư mục `<mã chương>_ban-nhap-N` mới, không ghi đè bản cũ; lần dàn đầu dùng thư mục chương đã có từ lúc chia trang. Trong đó có file
`.indd`, `hinh/` (PSD), `kich-ban/`, `ve/` (nháp và bản đẹp), `tham-chieu/` (sau khi đóng gói) và
`ke-hoach.json`. Đường dẫn bên trong là tương đối, nên chép thư mục đi đâu cũng mở được.

- `plan.js`: template, sức chứa, kiểm tra kế hoạch; không phụ thuộc InDesign.
- `arrange.js`: so mọi cách ngắt trang của cả chương bằng chữ đã đo, theo mạch truyện AI đánh dấu (đoạn liền ý, chỗ nên ngắt,
  khoảnh khắc đáng vẽ), rồi lấy cách tốt nhất. Các mức điểm nằm ở đầu file.
- `volume.js`: mã chương, tìm và xếp thứ tự các chương, đọc kịch bản cả tập.
- `engine.js`: đo chữ, dựng trang, đánh số trang cả tập. `psd.js`: ghi PSD tạm. `connector.js`: gửi việc cho Connector.
- `chapter.js`: đọc, ghi và xuất kế hoạch; đường dẫn tương đối; nhận ra trang đã đổi sau lần dàn.
- `draw.js`, `draw-plan.js`, `draw-pages.js`, `draw-view.js`: các bước vẽ, prompt và chữ ôm hình, phần InDesign, giao diện.
- `draw-batch.js`: hàng đợi khi vẽ nhiều trang cùng lúc.
- `figures.mjs` (Connector): tìm nhân vật trong tranh để chữ tránh. macOS dùng Vision có sẵn; Windows hỏi Codex, mỗi bản đẹp một lần.
- `scenes.mjs` (Connector): viết ý tưởng, prompt và bố cục. `scene-staging` đổi cỡ cảnh cho vừa phần trang trống và trả về ô của từng người để `draw-plan.js` vẽ bóng lên sơ đồ.
- `storyboard.js`: khớp thẻ hình với đoạn và trang, viết prompt từ thẻ. `storyboard.mjs` (Connector): đọc file Word.
- `scenes.mjs`, `picture.mjs` (Connector): nghĩ 4 phương án; cắt nháp, dò vật cản của chữ, thêm layer vào PSD.
- `translate.js`: file bản dịch và chương mẫu. `translate.mjs` (Connector): prompt dịch, kiểm tra đủ từng đoạn.
- `layout.mjs` (Connector): prompt chia trang. AI chỉ trả về số đoạn, không trả về lời văn để in.
  Liên kết với chương khác chỉ được giữ khi câu trích có thật trong kịch bản cả tập.
