# Thay đổi

## 0.13.0
- Thêm **⤢ Upscale** cho Codex, ChatGPT và Flow: vẽ lại vùng lớn thành các ô chồng mép cùng lúc rồi ghép thành một layer nét hơn. Chọn **Tiết kiệm** (tối đa 4 ô) hoặc **Nét nhất** (tối đa 9 ô), số lượt ảnh hiện trước khi chạy. Ô lỗi chạy lại riêng được.
- Upscale so từng phần của mỗi ô với ảnh gốc: chỗ nhỏ model vẽ lệch thì giữ ảnh gốc, lệch nhiều thì báo ô đó để chạy lại. Vùng tối đa khoảng 50 triệu điểm ảnh, ví dụ 8600×5800 px.
- Codex, ChatGPT và Flow chạy tối đa 4 ảnh cùng lúc mỗi bên (trước là 3, 2 và 1; InDesign với Flow trước là 3). Cần cập nhật và khởi động lại Connector.

## 0.12.6
- Phát hành TTPQ Dàn trang cho InDesign dưới dạng CCX riêng. Tab **Cập nhật** kiểm tra và cài phiên bản mới qua Connector; nếu Adobe chưa cài được, có thể mở bộ cài thủ công.
- TTPQ Dàn trang tách lựa chọn suy nghĩ (Codex hoặc Claude) và tạo ảnh (Codex hoặc Flow). Có thể cài, đăng nhập và chọn model, effort của Claude ngay trong panel.

## 0.12.5
- Vùng chọn dài được vẽ nét hơn: ảnh gửi đi giữ hình dạng vùng chọn thay vì luôn đệm thành hình vuông. Codex và ChatGPT nhận từ 1:3 đến 3:1, Flow nhận các tỉ lệ ngang đến 8:1 (cần khởi động lại Connector bản mới). Flow với vùng dọc và Antigravity vẫn gửi vuông.
- Panel nới vùng cắt bằng ảnh thật trước, chỉ đệm màu khi canvas không đủ. Ảnh trả về sai tỉ lệ không được ghép, để tránh méo.
- Thanh **Ngữ cảnh** kéo được xuống 5% cho vùng chọn rất lớn. Plugin vẫn chỉ tự giảm đến 20%.
- Ngữ cảnh tính theo cạnh dài và bằng nhau ở bốn phía; panel ghi mức dùng thật ("50% → dùng 20%") kèm lý do, ảnh xem trước đang mở tự cập nhật khi kéo thanh; gợi ý Flow 2K cho vùng ngang dài hơn 3:1, và báo khi vùng chọn phủ chỗ Flow đóng dấu.
- Sửa nút **Mở Connector** trên macOS báo `Extension "" is not accepted…` và không mở được.
- macOS: Connector mở ẩn, không hiện hộp thoại hay biểu tượng trên Dock. Mở ứng dụng TTPQ Connector lần nữa khi nó đang chạy thì mới hiện hộp thoại có nút Dừng. Cần chạy lại bộ cài để có phần này.
- Connector biết chia trang và dịch kịch bản Việt sang Anh cho panel InDesign TTPQ Dàn trang (bản thử), với model và effort tùy chọn.
- TTPQ Dàn trang: AI đọc được kịch bản cả tập để hiểu chương đang làm, so các đoạn để chọn cảnh then chốt thay vì theo tỷ lệ hình cố định, và đề xuất chương trọng điểm. Thêm 6 kiểu trang (tổng 13) và nền tối riêng cho từng trang.
- TTPQ Dàn trang nhắc khi nhịp trang đơn điệu: 3 trang đôi liền cùng một template, hoặc 4 trang đôi liền dày chữ.
- TTPQ Dàn trang có nút kiểm **Độ nét tranh** cho file chương đang mở: báo tranh thiếu dpi, tranh đã phóng to nên thiếu chi tiết dù file vẫn đủ 300 dpi, hình tạm chưa thay, link mất hoặc cũ.
- TTPQ Dàn trang vẽ tranh ngay trong từng trang đôi: 4 phương án nháp kèm chữ thật để chọn, bản đẹp, đặt vào PSD thành layer mới và cho chữ ôm theo nhân vật. Xem lớn từng phương án, cả 4 cạnh nhau hoặc bản đẹp bằng ứng dụng xem ảnh của máy. Bốn phương án tìm khoảnh khắc đáng nhớ của đoạn truyện thay vì diễn lại lời văn.
- TTPQ Dàn trang: ô **Prompt hình** để tự viết prompt, nút **Tối ưu prompt**, xem và sửa 4 ý tưởng trước khi vẽ, vẽ thẳng bản đẹp, xem prompt đầy đủ.
- TTPQ Dàn trang đánh mã `T54_C1.01` (tập 54, chương 1, hình 1) thay cho `T54_A01`. Chương mã cũ vẫn mở được.
- TTPQ Dàn trang có nút **Dừng** Connector ở đầu panel, hỏi lại khi còn việc đang chạy.
- TTPQ Dàn trang đọc **Storyboard…** (file Word kịch bản hình ảnh): chia trang theo các thẻ hình, điền sẵn Prompt hình, báo thẻ chưa có trang.
- TTPQ Dàn trang: tỳ kheo, tỳ kheo ni luôn được vẽ cạo tóc, không trang sức. Sửa lỗi 4 hình nháp bị cắt lệch khi nền trời gần trắng.
- TTPQ Dàn trang mở lại được chương đã làm hoặc nhận từ người khác (**Nhận thư mục chương…**, **Nhận file kế hoạch…**), **Xuất kế hoạch** và **Đóng gói chương**. Dàn lại mang theo tranh đã vẽ.
- TTPQ Dàn trang tạo ảnh được bằng **Google Flow** (Nano Banana 3, 1K hoặc 2K), chọn và thiết lập trong **Cài đặt › Tạo ảnh**. Dùng chung cửa sổ Chrome và tài khoản Flow với panel Photoshop.
- TTPQ Dàn trang: **Vẽ cả chương** vẽ nhiều trang đôi cùng lúc, 4 nháp mỗi trang hoặc bản đẹp. Connector chạy được 3 lượt Flow song song, mỗi lượt một tab và một dự án riêng.
- TTPQ Dàn trang: Flow được mở và cài đặt sẵn trong lúc AI nghĩ ý tưởng. Dòng trạng thái báo đúng từng bước: chờ lượt, chuẩn bị Flow, gửi ảnh, vẽ, tải về.
- TTPQ Dàn trang: chữ chạy tránh đúng đường viền nhân vật trong bản đẹp, kể cả khi nhân vật đứng giữa cột (macOS nhận diện ngay trên máy; Windows nhờ Codex nhìn tranh, mỗi bản đẹp một lần). Thiếu chỗ thì khung chữ tự nhích lên và nới nhẹ; không đủ chỗ thì báo rõ và có nút vẽ lại. Tranh đã đặt: bấm **Cho chữ ôm lại theo tranh**.
- TTPQ Dàn trang: trang đôi đã có tranh thì tranh và các nút sửa tranh lên đầu thẻ, phần còn lại thu thành từng dòng. Đặt vào trang rồi thì thẻ tách thành **Hình** và **Nội dung**: hai tab khi panel hẹp, hai cột khi panel rộng. Có nút sang trang chưa đặt tranh tiếp theo.
- TTPQ Dàn trang: **Vẽ thẳng bản đẹp** xếp sẵn nhân vật vào phần trang còn trống rồi mới vẽ. Sơ đồ gửi đi có bóng từng người đúng chỗ, đúng cỡ; nút **Xem bố cục trước** cho xem trước, không tốn lượt vẽ. Bốn phương án cũng có bóng người trong sơ đồ.
- TTPQ Dàn trang: nút **Vẽ lại với góc máy khác** giữ khoảnh khắc, tìm một signature shot giàu cảm xúc vừa phần trang trống; mỗi lần bấm là một cảnh khác. Vẽ bản đẹp từ nháp gửi kèm sơ đồ trang khi còn chỗ trong 4 ảnh.
- TTPQ Dàn trang có màn **Cài đặt** riêng: Model, Tạo ảnh, Thư viện. Chọn, sửa, thêm **Style Preset** và chọn thư mục profile ngay trong panel; preset sửa ở InDesign hay Photoshop thì panel kia cũng nhận. Từng trang đôi vẫn chọn được style riêng.
- TTPQ Dàn trang: sửa tranh trong Photoshop ở bất kỳ vùng nào, lưu PSD rồi bấm **Cho chữ ôm lại theo tranh**: panel đọc PSD đã sửa, chỉ cho chữ chạy lại ở trang có thay đổi gần chữ, trang kia giữ nguyên. Trước đây chữ vẫn chạy theo tranh AI gốc. Cần Connector bản mới.
- TTPQ Dàn trang: mỗi nhân vật trong hình là **Chính** (gửi ảnh profile) hoặc **Phụ** (chỉ mô tả bằng chữ, không chiếm chỗ ảnh). Mô tả ngoại hình dùng chung cho cả chương. Khi quá 4 ảnh, Đức Phật được giữ trước.
- TTPQ Dàn trang: đặt được tranh vào PSD có vùng chọn do panel Photoshop lưu; vùng chọn được giữ lại.
- TTPQ Dàn trang: nút **Sửa trong Photoshop** mở PSD của trang; panel Photoshop chọn sẵn vùng lỗi, đặt đường gióng ở khung chữ và điền mô tả, bạn xem lại rồi chạy. Cần cài lại Connector và cả hai panel.
- TTPQ Dàn trang: **Đạo diễn cả chương** giao cỡ cảnh, góc máy, ánh sáng, cảm xúc cho từng trang đôi và báo chỗ lặp. Không tốn lượt vẽ.
- TTPQ Dàn trang: thẻ storyboard hiện đủ từng mục và sửa được ngay trong kế hoạch, Prompt hình đổi theo. Đọc thêm mục **⑦ Nối cảnh** cho **Đạo diễn cả chương**; chương đã mở từ trước cần chọn lại file Word để có mục này.
- TTPQ Dàn trang: **Phác thô** vẽ 4 trang khác nhau trong một lượt, có chữ thật, rồi duyệt cả chương ở **Duyệt storyboard** trước khi vẽ bản đẹp. Bấm vào thẻ để tới trang đó trong InDesign, bấm **Mở** để cuộn tới trang đôi trong panel.
- TTPQ Dàn trang: đặt được phác thô vào PSD và InDesign để xem tổng thể cả chương khi duyệt storyboard. Bản đẹp đặt sau thay phác; **Độ nét tranh** báo trang nào mới là phác. Cần cài lại Connector.
- TTPQ Dàn trang: khung ghi chú hình tự dời ra bên trái trang đôi khi đặt tranh hoặc phác. Tắt được ở **Cài đặt › Tạo ảnh**, nơi có cả nút dời ngay cả chương.
- TTPQ Dàn trang: thẻ **Chương đang làm** ở đầu panel liệt kê các chương, tiến độ và giờ lưu; bấm **Mở** để chuyển chương, quay lại thì còn nguyên trang đang mở, ý muốn, storyboard, kịch bản cả tập và phong cách. File InDesign còn chỗ chưa lưu thì panel hỏi trước. **Xem thư mục** mở nơi lưu trong Finder.
- TTPQ Dàn trang: chương mới chia trang, chưa dàn, cũng có thư mục riêng và tự lưu. Dàn trang dùng luôn thư mục đó; Chia lại tạo bản mới, kế hoạch cũ mở lại được.
- TTPQ Dàn trang: chia trang theo cách mới. AI chỉ đọc truyện: đoạn nào liền ý, chỗ nào nên ngắt, khoảnh khắc nào đáng vẽ. Panel so mọi cách ngắt trang của cả chương bằng chữ đã đo rồi lấy cách tốt nhất: thẻ ưu tiên A nào cũng có hình, cảnh quan trọng đủ chỗ, không cắt giữa lời dẫn và lời thoại. **Chia nháp** khi có storyboard cũng chia theo thẻ. Trang báo cảnh quan trọng thiếu chỗ có nút **Đưa hình sang trang riêng**.
- TTPQ Dàn trang: kiểu **Chữ trên nền cảnh** được thay bằng **Chữ trên nền tĩnh**, không có người, chỉ cho trang nhiều chữ cạnh một trang hình cùng nơi, cùng giờ. Nền vẽ nối màu và ánh sáng từ tranh bên cạnh. Thẻ storyboard không còn vào kiểu này. Chương đã dàn bằng kiểu cũ giữ nguyên.
- TTPQ Dàn trang: tách lỗi phải sửa (viền đỏ) và gợi ý về nhịp trang, gợi ý có nút **Giữ như vậy**. Nhịp được xét theo cỡ hình và cỡ cảnh thay vì tên kiểu trang. Thêm kiểu **Một cảnh rộng, chữ dưới** (bản thử, chọn tay). Cần mở lại Connector.
- TTPQ Dàn trang: **So le** và **Hai cảnh** nhận hai thẻ storyboard. AI chỉ ra các cặp cảnh có quan hệ, hoặc ghép bằng tay ở thẻ; mỗi cảnh vẽ riêng một trang rồi ghép, vẽ lại từng cảnh được. Cần mở lại Connector bản mới.
- TTPQ Dàn trang: trong lúc AI đang vẽ hoặc phác, vẫn bấm được các nút chỉ để xem: **Tới trang**, **Xem lớn**, **Chỉ xem tranh**, **Mở**, lật danh sách duyệt. Nút khác bấm lúc này thì panel báo lý do thay vì im lặng.
- TTPQ Dàn trang: sửa lỗi phác thô bị lẫn một phần hình của trang khác khi AI chia tờ bốn hình không đều. Hình cao quá thì cắt bớt phía ít nét (thường là trời) thay vì cắt đều; hình bị cắt nhiều có cảnh báo. Cần mở lại Connector bản mới.
- TTPQ Dàn trang: phác thô chạm chữ thì chữ chạy tránh nhân vật trước; chưa đủ chỗ mới hạ hình, và chỉ hạ ít nhất có thể (không quá khoảng 5% trang). Vẫn không được thì giữ nguyên hình và báo **Cần xem lại**. Cỡ cảnh của thẻ luôn được giữ. Kế hoạch trang gợi ý khi chữ dài làm hình chỉ còn một dải thấp.
- TTPQ Dàn trang: nền rối dưới chữ không còn chặn việc hạ phác và cho chữ chạy tránh, chỉ hiện nhắc để bản đẹp vẽ nền yên hơn. Nút **Dịch hình, chạy lại chữ** áp dụng cho phác đã vẽ, không tốn lượt vẽ.
- TTPQ Dàn trang: phác đặt vào PSD là layer nguyên vẹn, dịch xuống chỉ đổi vị trí layer, phần ngoài trang không bị cắt. Dưới nó có layer **Phác thô, nền bù tạm**. Dịch, thu nhỏ hoặc sửa phác trong Photoshop rồi lưu, bấm **Cho chữ ôm lại theo PSD**; bản đẹp vẽ từ hình đã chỉnh. Cần mở lại Connector bản mới.
- TTPQ Dàn trang: sau khi dàn vẫn đổi được kiểu trang bằng cách bấm vào dòng **Kiểu trang**, rồi **Dàn lại trang này** ngay trong file InDesign đang có. Chỉ trang đã đổi được dựng lại, tranh đã vẽ giữ nguyên, bản trước lưu ở `ve/…-truoc-dan-lai.indd`. Thêm hoặc bớt trang đôi thì vẫn dàn lại cả chương vào thư mục mới.
- TTPQ Dàn trang: kiểu **Nhân vật lớn** và **Nhân vật hai góc** chỉ được chọn khi chữ đủ dài để ôm nhân vật. Trang nhiều chữ có một hai người thì ưu tiên kiểu này thay vì ép hình xuống dải thấp; cảnh quan trọng vẫn dành trang rộng. Trang đã chia mà chữ ngắn thì có gợi ý kèm nút **Đổi sang Một cảnh rộng**.
- TTPQ Dàn trang: chọn **Nhân vật lớn** hoặc **Nhân vật hai góc** thì AI được dặn vẽ người đứng gần và lớn ở giữa hoặc hai mép ngoài, chừa chỗ cho chữ chạy quanh. Thẻ storyboard ghi toàn cảnh hay đặc tả thì giữ nguyên cỡ cảnh, panel nhắc đổi kiểu trang.
- TTPQ Dàn trang: cuộn xuống trong một trang đôi đang mở thì đầu thẻ (số trang, kiểu trang, **Tới trang**) vẫn đứng ở trên cùng. Bấm vào để thu gọn trang.
- TTPQ Dàn trang: trang **Hai cảnh** và **So le** có bước phác thô: cả hai cảnh trong một lượt vẽ, không khung, hòa vào một nền chung có chữ thật nằm trên để duyệt. Phác lại được riêng một cảnh. Bản đẹp vẽ từng cảnh theo phác đó.
- TTPQ Dàn trang: hình nhỏ ở đầu thẻ đổi thành tranh của trang (bản đẹp, chưa có thì phác), vạch chữ mờ đè lên. Trang đã sửa mà chưa dàn lại thì trở về hình kiểu trang.
- TTPQ Dàn trang: đặt riêng các phác **đã duyệt** vào PSD, cho cả chương hoặc từng trang đôi.
- TTPQ Dàn trang: phác mới đặt được vào PSD đã lưu trong Photoshop. Phác thành layer trên cùng, các layer cũ vẫn còn ở dưới.
- TTPQ Dàn trang: sửa lỗi **Object is invalid** khi phác hoặc vẽ lại trang có chữ né nhân vật ở hai chỗ trên cùng một trang.
- TTPQ Dàn trang: phác và nháp tránh gáy sách tốt hơn. Sơ đồ gửi AI có dải gáy cho từng trang; mặt, tay, thân người và vật quan trọng tránh 10 mm mỗi bên gáy, người được đặt cách thêm 5 mm, ai lấn vào thì được đẩy ra. Kiểu **Nhân vật lớn** vẫn cho vai qua gáy. Cần mở lại Connector.
- TTPQ Dàn trang: kiểu **Nhân vật lớn** đặt mặt và tay trọn trên một trang, hai người thì mỗi người một trang. Bố cục xếp theo quy tắc cũ được xếp lại ở lần phác tới. Cần mở lại Connector.
- TTPQ Dàn trang: mỗi trang đôi có **Phác thô trang này** / **Phác lại trang này**, kèm ô ghi chỗ muốn đổi cho lần phác tới. Phác một trang được vẽ trọn cả tờ, nét gấp đôi mỗi chiều so với ô trong tờ 4 trang.
- TTPQ Dàn trang: trang đôi gọn lại còn một hàng nút cho bước kế tiếp và ba tab **Hình**, **Prompt**, **Trang**; các cách vẽ ít dùng nằm trong **Cách khác…**. Đầu trang dính có cả ba tab. Panel cập nhật không làm nhảy trang hay mất con trỏ khi đang gõ.
- TTPQ Dàn trang: ảnh profile gán sai có nút **Bỏ ảnh** cho cả chương, AI vẽ nhân vật theo mô tả bằng chữ. Mục **Nhân vật chưa có ảnh** gom các nhân vật này để viết ngoại hình dùng chung, **Gắn ảnh…** khi đã có profile, hoặc **Tìm lại trong thư mục profile** để tự gắn ảnh đúng tên.
- TTPQ Dàn trang: ảnh nhân vật không còn bị chọn chỉ vì trùng chữ chung như "trẻ", "thị". Ảnh khớp một phần, không khớp hoặc có nhiều ảnh cùng tên thì panel cảnh báo trước khi vẽ; bấm **Đúng** hoặc **Đổi** một lần là áp dụng cho cả chương.
- TTPQ Dàn trang: ô **Tinh thần chương** ở phần **Vẽ cả chương**, tối đa 300 ký tự, lưu theo chương và gửi kèm mọi bước đạo diễn, viết prompt, dàn cảnh, phác và vẽ đẹp. Prompt riêng của từng trang vẫn được ưu tiên. **Đạo diễn cả chương** hiện thêm mạch cảm xúc mà AI đọc được. Cần mở lại Connector bản mới.
- TTPQ Dàn trang: hình giữ đúng cỡ cảnh của thẻ (cận, trung, toàn); thiếu chỗ thì mép dưới trang cắt bớt người thay vì thu nhỏ cả cảnh. Nền chữ là vách, trời hoặc mưa của chính cảnh đó, không còn mảng màu phẳng. Không tự thêm tháp, chùa, tượng mà thẻ không nhắc.
- TTPQ Dàn trang: phác thô được hạ xuống để chừa chữ không còn dải sọc ở mép trên. Cần cài lại Connector.
- TTPQ Dàn trang: phần Kịch bản có nhãn chức năng cho từng ô.
- TTPQ Dàn trang: **Duyệt tranh** có **Kiểm lỗi** bằng AI (mặt, tay, nhân vật, tóc tu sĩ, chữ và dấu lạ), duyệt in từng trang và đặt mọi trang đã duyệt cùng lúc.
- TTPQ Dàn trang: thêm 4 kiểu trang theo tập 53, chọn bằng tay: **Hai cảnh, nhân vật lớn**, **So le ngược**, **Hai cảnh, chữ dưới**, **Nhân vật một góc**. Chọn được nhân vật lớn đứng ở trang nào. Bỏ kiểu **Ba cảnh nhỏ**; chương cũ đang dùng vẫn mở được. Cần khởi động lại Connector.
- TTPQ Dàn trang: **Cài đặt › Tài khoản** hiện hạn mức Codex đã dùng và giờ đặt lại, có nút **Làm mới**.
- TTPQ Dàn trang: hình không còn đẩy mất chữ khỏi trang. Nhân vật to quá thì chữ hiện đủ, nằm đè lên hình; trang báo “Thiếu chỗ cho chữ, cần phác lại” và không tự được đặt vào PSD khi chạy cả chương.
- TTPQ Dàn trang: chữ chỉ tránh người, không tránh cổng, hàng rào hay cây phía sau.
- TTPQ Dàn trang: phác lại trang thiếu chỗ chữ thì panel tự dặn AI vẽ nhân vật nhỏ lại.
- TTPQ Dàn trang: kiểu có nhân vật lớn chỉ tự chọn khi chữ cao tối đa 340 pt; chọn tay cho trang dài hơn thì có gợi ý.
- TTPQ Dàn trang: khi InDesign đang mở hộp thoại, panel chờ bạn đóng rồi tự làm tiếp, không báo lỗi cả nhóm trang.
- TTPQ Dàn trang: hình AI đã vẽ xong mà bước sau bị lỗi thì lần bấm sau dùng lại, không tốn thêm lượt (prompt, chữ và ảnh tham chiếu phải còn như cũ).
- TTPQ Dàn trang: sửa lỗi kiểu **So le**: lời dặn AI ở trang trái bảo chừa trống phía trên, trong khi hình nằm ở đó.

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
