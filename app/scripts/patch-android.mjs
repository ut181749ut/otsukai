// `npx cap add android` で作った Android プロジェクトに、おつかいAI独自の部品を足す(何度実行しても1回分だけ)
// - 共有を受け取る見えない画面(QuickShareActivity): 画面を切り替えず、裏で送って探す
// - 送信と結果待ち(WorkManager)、［買う］付きの通知
import { readFileSync, writeFileSync, mkdirSync, readdirSync, cpSync } from "node:fs";

const api = (process.env.OTSUKAI_API || "").replace(/\/$/, "");
if (!/^https:\/\/[^/]+$/.test(api)) { console.error("OTSUKAI_API に公開したおつかいAIのURL(https://…)を入れてください"); process.exit(1); }

// 1. Java のファイルを置く(サーバーのURLを埋め込む)
const pkgDir = "android/app/src/main/java/io/github/ut181749ut/otsukai";
mkdirSync(pkgDir, { recursive: true });
for (const f of readdirSync("android-extra").filter((f) => f.endsWith(".java"))) {
  writeFileSync(`${pkgDir}/${f}`, readFileSync(`android-extra/${f}`, "utf8").replaceAll("__OTSUKAI_API__", api));
}

// 2. AndroidManifest: 通知の権限と、共有の受け口になる見えない画面
const mPath = "android/app/src/main/AndroidManifest.xml";
let xml = readFileSync(mPath, "utf8");
const MARK = "<!-- otsukai:quickshare -->";
if (!xml.includes(MARK)) {
  if (!xml.includes("android.permission.POST_NOTIFICATIONS")) {
    xml = xml.replace(/<application/, `<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />\n    <application`);
  }
  const activity = `
        ${MARK}
        <activity
            android:name=".QuickShareActivity"
            android:label="おつかいAI"
            android:theme="@android:style/Theme.Translucent.NoTitleBar"
            android:excludeFromRecents="true"
            android:taskAffinity=""
            android:noHistory="true"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="image/*" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="text/plain" />
            </intent-filter>
        </activity>`;
  const i = xml.lastIndexOf("</application>");
  xml = xml.slice(0, i) + activity.trimEnd() + "\n    " + xml.slice(i);
  writeFileSync(mPath, xml);
  console.log("共有の受け口(あとで探す)を AndroidManifest.xml に足しました");
} else console.log("共有の受け口は設定済み");

// 3. WorkManager(裏での送信と結果待ち)
const gPath = "android/app/build.gradle";
let g = readFileSync(gPath, "utf8");
if (!g.includes("androidx.work:work-runtime")) {
  g = g.replace(/dependencies\s*\{/, (m) => `${m}\n    implementation "androidx.work:work-runtime:2.10.0"`);
  writeFileSync(gPath, g);
  console.log("WorkManager を build.gradle に足しました");
}

// 4. アプリのアイコン(黄色地にスクショの枠と虫めがね)
cpSync("android-extra/res", "android/app/src/main/res", { recursive: true });
console.log("アイコンを入れました");
