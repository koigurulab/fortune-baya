// /lib/fortune/format.js

// モデルが指示を無視して書きがちな呼び方を直す（「彼様」は不自然、「あなた様」「お相手様」は旧口調）
function fixHonorifics(text) {
  return String(text ?? "")
    .replace(/彼女様/g, "お相手")
    .replace(/彼氏様/g, "お相手")
    .replace(/彼様/g, "お相手")
    .replace(/お相手様/g, "お相手")
    .replace(/あなた様/g, "貴方");
}

// 旧口調（でございます・くださいませ等）が混ざるので、ばあやの口調に寄せる。
// 「ありがとうございます」は残す。
function fixVoice(text) {
  return String(text ?? "")
    .replace(/でございますわ/g, "ですわ")
    .replace(/でございます/g, "です")
    .replace(/(?<!ありがとう)ございます/g, "あります")
    .replace(/ございません/g, "ありません")
    .replace(/くださいませ/g, "くださいね")
    .replace(/いたします/g, "します")
    .replace(/いたしました/g, "しました")
    .replace(/ております/g, "ています")
    .replace(/ておりました/g, "ていました");
}

// 画面はMarkdownを表示しないので、モデルが付けがちな太字・見出し記号を外す（GPT-6は **見出し** を付けることがある）
function stripMarkdown(text) {
  return String(text ?? "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/^#{1,6}\s+/gm, "");
}

export function normalizeModelOutput(mode, content) {
  const fixed = fixVoice(fixHonorifics(stripMarkdown(content)));
  if (mode === "free_report") {
    return { format: "html", content: fixed };
  }
  return { format: "text", content: fixed };
}
