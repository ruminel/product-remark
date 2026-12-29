/* PDF 文本提取 + 回信文生成（无依赖，浏览器 / Node 均可运行） */
(function (root) {
  'use strict';

  // ---- 1. 把 pdf.js 的 textContent 还原成按行排列的文本 ----
  function reconstructLines(textContent) {
    var rows = [];
    (textContent.items || []).forEach(function (it) {
      if (!it.str || !it.str.trim()) return;
      var x = it.transform[4];
      var y = it.transform[5];
      var row = null;
      for (var i = 0; i < rows.length; i++) {
        if (Math.abs(rows[i].y - y) <= 2.2) { row = rows[i]; break; }
      }
      if (!row) { row = { y: y, items: [] }; rows.push(row); }
      row.items.push({ x: x, str: it.str, width: it.width || 0 });
    });
    rows.sort(function (a, b) { return b.y - a.y; }); // PDF 坐标 y 向上，先排上方
    return rows.map(function (row) {
      row.items.sort(function (a, b) { return a.x - b.x; });
      var line = '', prev = null;
      row.items.forEach(function (it) {
        if (prev) {
          var gap = it.x - (prev.x + prev.width);
          if (gap > 2.0) line += ' ';
        }
        line += it.str;
        prev = it;
      });
      return line;
    });
  }

  // ---- 2. 从还原后的文本里抓字段 ----
  // NFKC: 全角英数/记号归一（ＡＷＢ→AWB、－ＫＧＭ→-KGM、＊→*），日文汉字假名不变
  function normalize(text) {
    return text.normalize('NFKC').replace(/\u00a0/g, ' ');
  }

  function match(text, re, group) {
    var m = text.match(re);
    return m ? (m[group || 1] || '').trim() : '';
  }
  function pad2(s) { return ('0' + s).slice(-2); }

  // 只认「标签后面同一行确实写着的日期」，找不到就返回空；不猜、不用别的日期代替
  var DATE = '(\\d{4})[\\/.](\\d{1,2})[\\/.](\\d{1,2})';
  function dateAfter(text, label) {
    var m = text.match(new RegExp(label + '[ \\t:：]*' + DATE));
    return m ? m[1] + '/' + pad2(m[2]) + '/' + pad2(m[3]) : '';
  }

  function parseText(rawText) {
    var text = normalize(rawText);
    var f = {};

    // 例: ＡＷＢ番号＊ 611 - 802348611
    var awb = text.match(/(?:^|[^A-Z])AWB番号\*?\s*(\d{3})\s*-\s*(\d{6,12})/);
    f.marks = awb ? awb[1] + ' - ' + awb[2] : '';
    f.inquiry = awb ? awb[1] + awb[2] : '';   // 問い合わせ番号 = 記号及び番号去掉空格与连字符

    f.loadPort = match(text, /積込港\s+([A-Z0-9]{3,5})/);
    f.dischargePort = match(text, /仕向地\s+([A-Z0-9]{3,5})/);
    f.warehouse = match(text, /蔵置場所\s+([A-Z0-9]{4,8})/) ||
                  match(text, /現在蔵置場所\s+([A-Z0-9]{4,8})/);

    // 例: 到着便名 3U9371 / 02OCT KIX
    var flight = text.match(/到着便名\s+([A-Z0-9]+)\s*\/\s*(\d{2}[A-Z]{3})\s+([A-Z]{3})/);
    f.vessel = flight ? flight[1] : '';
    f.flightDate = flight ? flight[2] : '';   // 仅作参考显示，不自动填入任何年月日

    // 三个年月日：优先找同义标签，全部找不到就留空
    f.loadDate = dateAfter(text, '積込年月日') || dateAfter(text, '積込日時') ||
                 dateAfter(text, '積込日') || dateAfter(text, '搭載日時') ||
                 dateAfter(text, '出発日時');
    f.arrivalDate = dateAfter(text, '到着年月日') || dateAfter(text, '到着日時');
    f.storageDate = dateAfter(text, '空港蔵置場搬入日時') ||
                    dateAfter(text, 'その他蔵置場搬入日時') ||
                    dateAfter(text, '蔵置場搬入日時') ||
                    dateAfter(text, '搬入予定');

    f.grossWeight = match(text, /総重量\s+([\d,.]+)\s*-KGM/) ||
                    match(text, /総重量\s+([\d,.]+)/) ||
                    match(text, /AWB重量\s+([\d,.]+)/);

    f.order = ''; // 発注書番号：必须由操作员输入
    return f;
  }

  function parseTextContent(textContent) {
    var lines = reconstructLines(textContent);
    return { fields: parseText(lines.join('\n')), text: lines.join('\n') };
  }

  // ---- 3. 按模板生成回信文 ----
  var FIELD_KEYS = ['order', 'inquiry', 'loadPort', 'dischargePort', 'warehouse',
    'marks', 'vessel', 'loadDate', 'arrivalDate', 'storageDate', 'grossWeight'];

  function buildReply(f) {
    return [
      'お世話になっております。',
      '発注書' + (f.order || '') + 'について（問い合わせ番号：' + (f.inquiry || '') + '）',
      'の貨物情報になります',
      '食品届の発行手続きをお願いいたします',
      '・積込港・コード：' + (f.loadPort || ''),
      '・積卸港・コード：' + (f.dischargePort || ''),
      '・保管倉庫・コード：' + (f.warehouse || ''),
      '・貨物の記号及び番号 ：' + (f.marks || ''),
      '・船舶又は航空機の名称又は便名：' + (f.vessel || ''),
      '・積　込　年　月　日：' + (f.loadDate || ''),
      '・到　着　年　月　日：' + (f.arrivalDate || ''),
      '・搬　入　年　月　日：' + (f.storageDate || ''),
      '※※食品等輸入届出書の本人控え捺印済みのPDFまたは電子届出（FAINS）を弊社へご提供お願いいたします※※',
      '貨物総重量（グロスウエイト）：' + (f.grossWeight || '') + ' kg',
      '*上記の重量は外装も含めてすべて商品の総重量になりますが、食品届出には食品届該当商品自身の重量のみご記入お願い致します。',
      '（食品届出書の重量は貨物総重量（グロスウエイト）より下回るのが正しい重量です）'
    ].join('\n');
  }

  var api = {
    reconstructLines: reconstructLines,
    parseText: parseText,
    parseTextContent: parseTextContent,
    buildReply: buildReply,
    FIELD_KEYS: FIELD_KEYS
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.PdfFieldParser = api;
})(typeof window !== 'undefined' ? window : globalThis);
