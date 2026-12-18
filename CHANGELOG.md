# Thay đổi

## 0.12.4
- **Khớp độ nét** (mặc định bật): phần sửa không còn mềm hơn hẳn hình xung quanh. Panel so độ nét của nền ở ảnh gốc và ảnh trả về, ưu tiên phần sát vùng chọn, rồi làm nét hoặc làm mềm phần sửa cho gần bằng, không tạo viền sáng.
- Vùng chọn lớn được vẽ nét hơn: ngữ cảnh tự giảm khi vùng cắt lớn hơn ảnh model trả về, và Flow 2K nhận ảnh gốc đến 2048 px thay vì 1024 px.
- Dòng cỡ vùng chọn báo trước khi kết quả phải phóng to nhiều ("phóng 2,4×, sẽ mềm"); Chi tiết của tác vụ ghi mức phóng thật.
- Cài đặt không còn mất khi cập nhật, cài lại plugin hoặc lên phiên bản Photoshop mới: panel giữ một bản sao trong `~/TTPQ AI Studio Connection/settings.json` và tự khôi phục khi kho của Photoshop bị trống. Gồm model, mức, tùy chọn sửa vùng chọn, Style Preset, Prompt gần đây và thư mục nhân vật.
- Cập nhật từ bản cũ hơn cũng không mất: khi khởi động và trước khi cài plugin, Connector tự đọc cài đặt trong kho của Photoshop (chỉ đọc) để lập bản sao đầu tiên.
- Windows: trước khi gỡ plugin cũ để cài bản mới, Connector và bộ cài chép kho cài đặt của Photoshop, rồi đặt lại nếu bị mất.
- Nhớ thêm Style Preset đang chọn, tỉ lệ ảnh, nơi đặt kết quả và "Gửi bản đồ vùng chọn"; trước đây mỗi lần mở lại Photoshop là về mặc định.

## 0.12.3
- Giao diện gọn cho panel hẹp (dưới khoảng 360 px, gồm cả cỡ mặc định): model, số biến thể và mức gộp thành một hàng nút, bấm nút nào thì các lựa chọn của nút đó hiện bên dưới. Phần soạn mô tả thấp đi gần một nửa, nên phần trên không còn bị che.
- Prompt gần đây thu vào nút ↻ cạnh ô mô tả, mỗi prompt một dòng.
- Sửa lỗi chữ trên tab và nút bị gãy dòng hoặc tràn ra ngoài, và ô mô tả lệch khỏi lề, khi panel hẹp.
- Đổi nhân vật: bật ⇄ Nhân vật rồi viết tự do trong ô mô tả, gõ @ để chọn nhân vật, ví dụ "thay người bên trái bằng @Lan, cho cười nhẹ". Panel luôn thêm chỉ dẫn kỹ thuật bên trong; gõ "thay … bằng @tên" thì chế độ tự bật. Bỏ bảng chọn, ô "Thay ai?" và nút Mặt & tóc / Cả đồ (muốn đổi cả quần áo thì ghi "cả trang phục"). Thay được nhiều người trong một câu.
- ✨ Viết rõ đổi tên thành ✨ Tối ưu prompt, viết theo ba dòng Làm / Giữ / Tránh, và có kiểu riêng cho Đổi nhân vật.
- Generative fill luôn gửi chỉ dẫn nối cảnh qua mép vùng chọn, kể cả khi có gõ mô tả.
- Nhân vật gắn bằng @ không còn được gửi khi tên đã bị xóa khỏi mô tả; tên gõ tay hoặc lấy từ Prompt gần đây được tự gắn ảnh.

## 0.12.2
- Cài đặt đổi từ danh sách sang 4 tab: Tài khoản, Tạo ảnh, Thư viện, Hệ thống. Chuyển mục không cần quay lại. Tab nằm ngang khi panel hẹp và tự thành cột bên trái khi panel rộng; thanh tab đứng yên khi cuộn. Dấu ✓ là đã sẵn sàng, dấu ! là cần bạn xử lý. Cài đặt mở lại đúng tab dùng lần trước.

## 0.12.1
- Cài đặt gọn như trên điện thoại: một danh sách ngắn có trạng thái từng mục (tài khoản, model, sửa vùng chọn, preset, profile, phiên bản), bấm vào thì mở trang riêng; ← hoặc Esc để quay lại. Mục cần bạn xử lý hiện ở đầu danh sách. Khi ở Cài đặt, ô mô tả và danh sách tác vụ được ẩn để có thêm chỗ; tác vụ vẫn chạy và dòng trạng thái vẫn hiện.
- Sửa lỗi nút ✨ Viết rõ và ＋ Thay ai? phải bấm 2 lần khi đang gõ mô tả.
- Mức của model (effort của Codex, mức trả lời của ChatGPT, cỡ ảnh của Flow) chuyển từ Cài đặt ra màn hình chính, thành nút cạnh thời gian ước tính. Mỗi model nhớ mức riêng.
- Flow: sửa lỗi "không thấy nút New project" khi cửa sổ Chrome rộng. Ở cửa sổ rộng, Flow giấu nút này trong tab Projects và mở sẵn chế độ Agent không có phần cài đặt ảnh; Connector giờ tự chuyển về đúng chỗ.
- Flow: mỗi tác vụ bắt đầu bằng việc đưa trang về màn sẵn sàng, trong một tab riêng của TTPQ. Trước khi tạo ảnh mà có gì không đúng thì tự làm lại tối đa 3 lần, chưa tốn lượt nào. Ngay trước khi tạo, cài đặt, mô tả, ảnh đính kèm và số credit được kiểm tra lại.
- Flow: khi cần bạn bấm Allow, xác minh hoặc xác nhận quyền dùng ảnh, tác vụ hiện "⏸ Chờ bạn…" rồi tự chạy tiếp, không còn báo lỗi ngay.
- Flow: đóng tab hoặc chuyển trang sau khi đã bấm tạo thì Connector mở lại dự án để lấy ảnh, không tạo lần nữa.
- Flow: sửa lỗi có thể nhận nhầm ảnh cũ trong dự án làm kết quả.
- Nhật ký Connector ghi lý do khi tác vụ lỗi.

## 0.12.0
- Thêm nút ✨ Viết rõ ở ô mô tả và trong form ✎: Codex xem vùng chọn cùng ảnh tham chiếu rồi viết ý ngắn của bạn thành mô tả rõ ràng để bạn xem trước khi tạo ảnh. Có ↩ Câu gốc để quay lại, và ghi chú khi ý chưa rõ hoặc vật được nhắc không có trong ảnh.
- Danh sách tác vụ gọn lại thành hàng ô nhỏ xếp ngang, chỉ tác vụ đang chọn mới hiện nội dung và nút. Tác vụ lỗi tự hiện ra.
- Sửa lỗi trên Windows: bấm vào ô mô tả trống thì sửa luôn cả chữ gợi ý. Gợi ý giờ nằm ở dòng riêng dưới ô.

## 0.11.0
- Danh sách tác vụ: nút ✎ để sửa mô tả, đổi model hoặc gửi cho nhiều model cùng lúc, trên đúng vùng chọn và ảnh tham chiếu lúc đầu. Kết quả cũ được giữ nguyên.
- Mỗi dòng tác vụ ghi rõ model đang dùng.
- Đổi nhân vật: bảng chọn có ảnh, tìm theo tên không cần dấu, nhân vật vừa dùng đứng đầu; chọn xong thu lại một dòng. Ảnh mới trong thư mục tự hiện.
- Đổi nhân vật: ô mô tả giờ là yêu cầu thêm (ví dụ "cho cười nhẹ"); người cần thay ghi ở "＋ Thay ai?".
- Đổi nhân vật: viết lại chỉ dẫn cho model để chỉ lấy nhận dạng từ profile, còn ánh sáng, góc mặt, biểu cảm và nét vẽ theo ảnh gốc.
- Sửa vùng chọn sát góc, sát mép: căn cả vị trí lẫn zoom chính xác hơn, nên kết quả không còn lệch ở góc khi model trả ảnh bị zoom nhẹ. Nền phẳng hoặc bị vẽ lại không còn làm ảnh bị dời nhầm.
- Mép canvas không còn bị lem màu hay kéo vệt; chỗ model dời khung làm thiếu ảnh được hòa dần vào ảnh gốc thay vì cắt thẳng.
- Vùng chọn có feather rộng không còn bị khung cắt ngang; vùng chọn rất lớn luôn chừa một dải nền quanh mép (trừ phía sát mép canvas).

## 0.10.0
- Thêm ChatGPT web (thử nghiệm): tạo ảnh bằng chế độ chat trên trang ChatGPT, trong cùng cửa sổ Chrome riêng với Google Flow. Chạy tối đa 2 ảnh cùng lúc, chọn được mức trả lời (Instant hoặc các mức suy nghĩ lâu hơn). Thiết lập trong Cài đặt → ChatGPT web.
- Lưu ý: điều khoản của OpenAI cấm lấy kết quả ChatGPT bằng cách tự động; tài khoản có thể bị hạn chế. Chưa thử ChatGPT web trên Windows.
- Nút model "GPT" đổi tên thành "Codex".

## 0.9.1
- Google Flow: sửa lỗi đã đăng nhập mà bước "3 · Kết nối" vẫn báo chưa đăng nhập. Nếu Flow không hiện nút New project, panel hướng dẫn tự mở một dự án để dùng.
- Google Flow: bước "2 · Cho phép" có trang hướng dẫn rõ từng bước, kèm nút sao chép địa chỉ cần mở. Bước đã xong hiện dấu ✓.
- Sửa nhãn "⚡ 1K" bị cắt chữ.

## 0.9.0
- Chạy nhiều tác vụ ảnh cùng lúc: bấm chạy xong là chọn được vùng khác hoặc tài liệu khác ngay. Mỗi lần bấm là một dòng trong danh sách tác vụ, hủy hoặc chạy lại riêng được. GPT Image chạy tối đa 3 ảnh song song; Nano Banana và Flow chạy lần lượt.
- Ảnh xong được đặt vào đúng tài liệu gốc, giữ nguyên tài liệu và layer đang chọn. Photoshop bận thì panel tự thử lại; tài liệu đã đóng thì ảnh vẫn giữ để mở riêng.
- Thêm Google Flow (thử nghiệm): tạo ảnh Nano Banana 3 bằng hạn mức Flow của gói Google AI, cỡ ⚡ 1K, 1K hoặc 2K, 2–4 biến thể trong một lượt. Cần Google Chrome 144 trở lên; thiết lập ba bước trong Cài đặt → Google Flow.
- Lưu ý khi dùng Flow: ảnh có thể có watermark của Google tùy khu vực và gói; tự động hóa trang Flow có thể trái điều khoản của Google và khiến tài khoản bị hạn chế. Chưa thử Flow trên Windows.
- Nhãn gọn hơn: GPT, NB3, Flow, ✦ Fill, ⇄ Nhân vật và các nút icon trong danh sách tác vụ. Di chuột lên để xem tên đầy đủ.

## 0.8.4
- Sửa lỗi kết quả bị lệch khi vùng chọn lớn: plugin cắt nhầm phần khác của trang để gửi đi. Chép ảnh và ảnh tham chiếu lấy từ Photoshop cũng được sửa theo.
- Thêm nút "Xem ảnh sẽ gửi" cạnh nút Sửa vùng chọn: xem ảnh gốc đã cắt, bản đồ vùng sửa và ảnh tham chiếu, không tốn lượt tạo ảnh.
- Dòng kết quả hiện cảnh báo khi ảnh trả về không khớp khung gốc.

## 0.8.3
- macOS: sửa lỗi Connector đã lên bản mới nhưng Photoshop vẫn nạp plugin cũ dù khởi động lại nhiều lần. Connector giờ gỡ các bản đăng ký thừa sau mỗi lần cài và mỗi khi panel kết nối.
- Máy đang bị kẹt: cập nhật, đợi panel kết nối lại rồi khởi động lại Photoshop một lần.

## 0.8.2
- GPT Image trả ảnh nhanh hơn, khoảng 6–7 giây mỗi lượt trong thử nghiệm: nhận ảnh ngay khi vẽ xong và bỏ bước chuẩn bị thừa của Codex.
- Effort "Auto" giờ dùng mức low nếu model có mức này. Mức bạn tự chọn vẫn được giữ nguyên; chuyển sang Auto hoặc low để có ảnh nhanh nhất.

## 0.8.1
- Nano Banana 3: thêm nút "Cài Antigravity CLI" khi máy chưa có. Connector chạy script cài chính thức của Google cho riêng người dùng đó (Windows và macOS), rồi mở bước đăng nhập Google.
- Cài lỗi thì panel hiện lý do và lệnh để tự chạy.

## 0.8.0
- Thêm Nano Banana 3 qua tài khoản Google, không cần API key: chọn ở mục "Model ảnh" ngay trên nút chạy, dùng được cho Sửa vùng chọn, Generative fill, Đổi nhân vật và Tạo ảnh. Cần cài Antigravity CLI (agy) và đăng nhập Google trên máy. GPT Image vẫn là mặc định.
- Cài đặt có thẻ "Nano Banana 3 · Google": đăng nhập, đổi tài khoản và xem hạn mức.
- Ảnh từ Nano Banana 3 khoảng 1K; Google có thể giới hạn riêng số lượt tạo ảnh.

## 0.7.4
- Đổi nhân vật: danh sách Profile đích hiện sẵn ảnh trong thư mục profile và tự gắn ảnh bạn chọn, không cần gõ @. Thêm nút "Chọn ảnh…" (lấy từ máy) và "Từ layer đang chọn", kèm ảnh thu nhỏ của profile đang dùng.
- Đổi sang profile khác thì ảnh cũ được thay; chuyển sang tác vụ khác thì ảnh profile tạm được gỡ để không bị gửi kèm.

## 0.7.3
- Sửa lỗi "Sửa vùng chọn" ghép nhầm vị trí và kéo vệt ở mép, hay gặp khi vùng chọn sát mép ảnh hoặc trang có mảng trắng lớn: căn lệch giờ so theo nét vẽ và loại các vị trí làm mất quá nhiều vùng chọn.
- Vùng cắt gửi cho model được giữ vuông trong canvas khi còn đủ ngữ cảnh, để model ít dời khung hơn.
- Khi model dời khung làm mất một phần vùng chọn, phần đó để trống (vẫn thấy ảnh gốc) và panel báo mất bao nhiêu. Khi ảnh trả về không khớp khung, panel báo nên chạy lại.

## 0.7.2
- Nút "Khởi động lại Photoshop" khi plugin cũ hơn Connector: Connector yêu cầu Photoshop tắt (vẫn hỏi lưu file), cài plugin rồi tự mở lại Photoshop.
- macOS: plugin được cài thử ngay khi cập nhật, sau đó chỉ cần khởi động lại Photoshop; Connector kiểm tra lại khi Photoshop tắt.
- Connector nhận ra Photoshop tắt trong khoảng 1 giây (trước là 4 giây), báo khi cài xong, và panel nói rõ nếu Photoshop được mở lại trước khi kịp cài.

## 0.7.1
- Sửa lỗi "Image data with alpha cannot be encoded as jpeg" khi sửa vùng chọn trên ảnh không có layer Background.

## 0.7.0
- Tác vụ nhanh mới, thay cho Xóa vật thể, Thay bằng…, Thêm vào… và Lấp nền: "Generative fill" (để trống mô tả để điền theo cảnh, hoặc mở rộng ảnh) và "Đổi nhân vật…" (thay nhân vật bằng ảnh profile, giữ pose và biểu cảm; chọn chỉ đổi nhận diện hoặc đổi cả trang phục).
- Sửa được vùng chọn có phần canvas trong suốt, ví dụ phần vừa mở rộng canvas. Với vùng này, khớp màu, căn lệch và khớp hạt được tắt.
- Tự chuyển sang RGB 8 bit: khi "Sửa vùng chọn" hoặc "Hòa màu lại" gặp ảnh CMYK, Grayscale, Lab, 16/32 bit…, panel hỏi xác nhận rồi chuyển như Image → Mode (một bước History). Có tùy chọn tự chuyển không hỏi.
- Tab "Công cụ" gom các tool thuần Photoshop: Chuyển sang RGB 8 bit, Chép ảnh, Vùng chọn cũ, Hòa màu lại layer (chuyển từ Cài đặt).
- Chuyển sang CMYK để in (tab Công cụ): Convert to Profile với profile in (Japan Color 2001 Coated mặc định, FOGRA39, GRACoL, SWOP hoặc profile nhà in đã cài), Relative Colorimetric hoặc Perceptual, Black Point Compensation. "Kiểm tra màu" đo trước bao nhiêu % ảnh sẽ đổi màu khi in và chọn được các vùng đó; tùy chọn giữ một bản RGB gốc. Ảnh CMYK luôn được hỏi trước khi chuyển ngược về RGB.
- Codex · Photoshop (thử nghiệm): gõ yêu cầu trong tab Công cụ, Codex làm bằng 26 thao tác Photoshop định sẵn (layer, group, mask, vùng chọn, adjustment layer, filter, đổi cỡ/cắt/xoay canvas…). Mặc định xem kế hoạch trước khi làm; nút Hoàn tác đưa ảnh về trước lúc Codex chạy. Cần Connector 0.7.0.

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
