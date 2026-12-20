// "Sửa trong Photoshop": turns one thing that is wrong in a placed picture into a request for the Photoshop
// panel: which PSD, which area, what to write. No InDesign, no files here. All measures are points of the spread.

// An issue is { text, fix, box }: what is wrong, what to do about it, and where, as far as that is known.
// Those found by measuring the text have only the text, which names the page.
const pageOf = text => (/trang trái/.test(text) ? 'trai' : /trang phải/.test(text) ? 'phai' : '');
const aboutPeople = /Không đủ chỗ|Hình nằm dưới chữ|không đủ chỗ/;
const aboutGround = /còn rối|khó đọc/;

// Where to work. A person that has to move needs room for the old place and the new one: the whole page below
// the first line, but not over the spine, where the other page begins.
function regionOf(issue, zones, area) {
  const all = { left: -area.bleed, top: -area.bleed, right: area.width + area.bleed, bottom: area.height + area.bleed };
  if (issue.box) {
    const { left, top, right, bottom } = issue.box;
    const air = Math.max(12, 0.12 * Math.max(right - left, bottom - top)); // the new outline may be larger
    return { left: Math.max(all.left, left - air), top: Math.max(all.top, top - air), right: Math.min(all.right, right + air), bottom: Math.min(all.bottom, bottom + air) };
  }
  const page = pageOf(issue.text);
  const half = page === 'phai' ? { ...all, left: area.width / 2 + 6 } : { ...all, right: area.width / 2 - 6 };
  if (aboutGround.test(issue.text)) {
    const under = zones.filter(zone => !page || zone.page === page);
    if (!under.length) return null;
    return { left: Math.min(...under.map(zone => zone.left)) - 12, top: Math.min(...under.map(zone => zone.top)) - 12, right: Math.max(...under.map(zone => zone.right)) + 12, bottom: Math.max(...under.map(zone => zone.bottom)) + 12 };
  }
  if (!page || !aboutPeople.test(issue.text)) return null;
  const zone = zones.find(one => one.page === page);
  return { ...half, top: Math.max(all.top, (zone ? zone.top : 0) - 14) };
}

// Where text lies inside the region, told as a share of it, because the painter sees only the region.
function keepClear(region, zones) {
  const height = region.bottom - region.top;
  const inside = zones.filter(zone => zone.left < region.right && zone.right > region.left && zone.top < region.bottom && zone.bottom > region.top);
  if (!inside.length) return '';
  const top = Math.min(...inside.map(zone => zone.top));
  const bottom = Math.max(...inside.map(zone => zone.bottom));
  const share = value => Math.max(0, Math.min(100, Math.round((value - region.top) / height * 100)));
  const ink = inside[0].ink || [0, 0, 0];
  const ground = 0.3 * ink[0] + 0.6 * ink[1] + 0.1 * ink[2] > 128 ? 'tối và phẳng' : 'sáng và phẳng';
  const [from, to] = [share(top - 10), share(bottom + 10)];
  if (from < 12 && to > 88) return `Chữ truyện sẽ in lên vùng này: giữ nền ${ground}, không thêm mặt, tay hay chi tiết mới.`;
  if (from < 12) return `Phần trên của vùng chọn, đến khoảng ${to}% chiều cao, là chỗ in chữ: giữ nền ${ground}, không có mặt, đầu, tay hay vật gì ở đó.`;
  if (to > 88) return `Phần dưới của vùng chọn, từ khoảng ${from}% chiều cao trở xuống, là chỗ in chữ: giữ nền ${ground}, không có người hay vật gì ở đó.`;
  return `Khoảng từ ${from}% đến ${to}% chiều cao của vùng chọn là chỗ in chữ: giữ nền ${ground} và trống ở đó.`;
}

function promptFor(issue, region, zones) {
  if (aboutGround.test(issue.text) && !issue.fix) return 'Làm nền trong vùng chọn phẳng, êm và đều màu hơn, bớt chi tiết nhỏ. Giữ nguyên người, ánh sáng và tông màu của cảnh. ' + keepClear(region, zones);
  const what = issue.fix || (region && aboutPeople.test(issue.text)
    ? 'Đổi tư thế hoặc dời nhân vật thấp xuống và ra phía mép ngoài để chừa chỗ cho chữ. Giữ nguyên gương mặt, trang phục, ánh sáng và nét vẽ. Vẽ tiếp nền ở chỗ cũ.' : '');
  return [what, region ? keepClear(region, zones) : ''].filter(Boolean).join(' ');
}

// For the Photoshop panel. shares: 0 to 1 of the whole PSD, which has the bleed on every side.
function requestOf({ name, psd, issue = null, zones, area, id, at }) {
  const shares = box => {
    const [width, height] = [area.width + 2 * area.bleed, area.height + 2 * area.bleed];
    const part = (value, whole) => Math.max(0, Math.min(1, (value + area.bleed) / whole));
    return { left: part(box.left, width), top: part(box.top, height), right: part(box.right, width), bottom: part(box.bottom, height) };
  };
  const region = issue ? regionOf(issue, zones, area) : null;
  return {
    format: 'ttpq-sua-anh', id, at, name, psd, issue: issue ? issue.text : '', prompt: issue ? promptFor(issue, region, zones) : '',
    region: region ? shares(region) : null, text: zones.map(zone => shares(zone)),
  };
}

module.exports = { regionOf, keepClear, promptFor, requestOf };
