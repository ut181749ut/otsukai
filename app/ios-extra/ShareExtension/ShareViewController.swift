// おつかいAI の共有拡張: 写真・スクショ・文字を受け取り、アプリを開かずに受け箱API へ直接アップロードする。
// サーバーが裏で商品を探し、見つかったらプッシュ通知(APNs)で知らせる。動画を見たままでいい。
import UIKit
import UniformTypeIdentifiers

let APP_GROUP_ID = "group.io.github.ut181749ut.otsukai"
// ビルド時に patch-ios.rb が本物のURLに置き換える
let API_BASE = "__OTSUKAI_API__"

class ShareViewController: UIViewController {
    private let card = UIView()
    private let label = UILabel()

    override func viewDidLoad() {
        super.viewDidLoad()
        // 真っ白な全画面はやめ、薄暗い幕+中央の小さなトーストだけにする(目障りな白画面対策)
        view.backgroundColor = UIColor.black.withAlphaComponent(0.28)

        card.backgroundColor = UIColor(white: 0.1, alpha: 0.95)
        card.layer.cornerRadius = 16
        card.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(card)

        label.text = "送信中…"
        label.textColor = .white
        label.font = .systemFont(ofSize: 15, weight: .medium)
        label.textAlignment = .center
        label.numberOfLines = 0
        label.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(label)

        NSLayoutConstraint.activate([
            card.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            card.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            card.leadingAnchor.constraint(greaterThanOrEqualTo: view.leadingAnchor, constant: 48),
            card.trailingAnchor.constraint(lessThanOrEqualTo: view.trailingAnchor, constant: -48),
            label.topAnchor.constraint(equalTo: card.topAnchor, constant: 16),
            label.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -16),
            label.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 20),
            label.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -20),
        ])

        ping("open")   // 起動した合図をサーバーへ(起動すらしてないのか切り分ける)
        Task { await handleShare() }
    }

    // サーバーに「ここまで来た」と知らせるだけの軽い合図(待たない)
    private func ping(_ e: String, _ info: String = "") {
        var s = API_BASE + "/api/_ping?e=" + e + "&d=" + String(deviceId().suffix(6))
        if !info.isEmpty, let enc = info.addingPercentEncoding(withAllowedCharacters: .alphanumerics) { s += "&i=" + enc }
        guard let u = URL(string: s) else { return }
        URLSession.shared.dataTask(with: u).resume()
    }

    private func handleShare() async {
        var text = ""
        var imageDataURL: String?
        var thumbDataURL: String?
        let providers = (extensionContext?.inputItems as? [NSExtensionItem] ?? []).flatMap { $0.attachments ?? [] }

        for p in providers {
            if imageDataURL == nil, p.hasItemConformingToTypeIdentifier(UTType.image.identifier),
               let image = await loadImage(p) {
                imageDataURL = jpegDataURL(image, maxSide: 1280)
                thumbDataURL = jpegDataURL(image, maxSide: 180, quality: 0.5)   // 一覧用の小さいサムネ(軽く)
            } else if p.hasItemConformingToTypeIdentifier(UTType.url.identifier),
                      let url = try? await p.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL {
                text = url.absoluteString
            } else if p.hasItemConformingToTypeIdentifier(UTType.plainText.identifier),
                      let s = try? await p.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String {
                text = s
            }
        }

        ping("got", imageDataURL != nil ? "img" : (text.isEmpty ? "none" : "text"))
        let ok = await upload(image: imageDataURL, thumb: thumbDataURL, text: text)
        ping(ok ? "upok" : "upng")
        await MainActor.run {
            self.label.text = ok ? "送りました" : "送れませんでした"
            DispatchQueue.main.asyncAfter(deadline: .now() + (ok ? 0.3 : 1.5)) {
                self.extensionContext?.completeRequest(returningItems: nil)
            }
        }
    }

    // 受け箱に直接アップロード(アプリは開かない)
    private func upload(image: String?, thumb: String?, text: String) async -> Bool {
        guard image != nil || !text.isEmpty else { return false }
        guard let url = URL(string: API_BASE + "/api/inbox/add") else { return false }
        var body: [String: Any] = ["device": deviceId(), "text": String(text.prefix(300))]
        if let image = image { body["image"] = image }
        if let thumb = thumb { body["thumb"] = thumb }
        guard let data = try? JSONSerialization.data(withJSONObject: body) else { return false }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = data
        req.timeoutInterval = 25
        do {
            let (_, resp) = try await URLSession.shared.data(for: req)
            return (resp as? HTTPURLResponse).map { (200..<300).contains($0.statusCode) } ?? false
        } catch { return false }
    }

    // アプリと共通の端末ID。identifierForVendor は同じ開発元のアプリと拡張で同じ値になる。
    // これでアプリ本体と必ず一致する(App Group の設定に依存しない)。
    private func deviceId() -> String {
        if let v = UIDevice.current.identifierForVendor?.uuidString, !v.isEmpty { return v }
        // 取れない時だけ App Group のフォールバック
        let d = UserDefaults(suiteName: APP_GROUP_ID)
        if let id = d?.string(forKey: "otsukai.device"), !id.isEmpty { return id }
        let chars = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789")
        let id = String((0..<24).map { _ in chars.randomElement()! })
        d?.set(id, forKey: "otsukai.device")
        return id
    }

    private func loadImage(_ p: NSItemProvider) async -> UIImage? {
        guard let item = try? await p.loadItem(forTypeIdentifier: UTType.image.identifier) else { return nil }
        if let img = item as? UIImage { return img }
        if let url = item as? URL, let data = try? Data(contentsOf: url) { return UIImage(data: data) }
        if let data = item as? Data { return UIImage(data: data) }
        return nil
    }

    private func jpegDataURL(_ image: UIImage, maxSide: CGFloat, quality: CGFloat = 0.85) -> String? {
        let s = min(1, maxSide / max(image.size.width, image.size.height))
        let size = CGSize(width: floor(image.size.width * s), height: floor(image.size.height * s))
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1
        let resized = UIGraphicsImageRenderer(size: size, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
        guard let jpeg = resized.jpegData(compressionQuality: quality) else { return nil }
        return "data:image/jpeg;base64," + jpeg.base64EncodedString()
    }
}
