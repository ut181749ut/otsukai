// おつかいAI の共有拡張: 写真・スクショ・文字を受け取り、App Group に置いて本体アプリを開く。
// 本体アプリでは @capgo/capacitor-share-target が App Group を読み、画面に "shareReceived" を届ける。
import UIKit
import UniformTypeIdentifiers

let APP_GROUP_ID = "group.io.github.ut181749ut.otsukai"
let APP_URL = URL(string: "otsukai://share")!

class ShareViewController: UIViewController {
    private let label = UILabel()

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0.98, green: 0.97, blue: 0.95, alpha: 1)
        label.text = "おつかいAIに送っています…"
        label.textAlignment = .center
        label.numberOfLines = 0
        label.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(label)
        NSLayoutConstraint.activate([
            label.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            label.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            label.leadingAnchor.constraint(greaterThanOrEqualTo: view.leadingAnchor, constant: 24),
        ])
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        Task { await handleShare() }
    }

    private func handleShare() async {
        var texts: [String] = []
        var files: [[String: Any]] = []
        let providers = (extensionContext?.inputItems as? [NSExtensionItem] ?? []).flatMap { $0.attachments ?? [] }

        for p in providers {
            if files.isEmpty, p.hasItemConformingToTypeIdentifier(UTType.image.identifier),
               let image = await loadImage(p), let dataURL = jpegDataURL(image) {
                files.append(["uri": dataURL, "name": "shared.jpg", "mimeType": "image/jpeg"])
            } else if p.hasItemConformingToTypeIdentifier(UTType.url.identifier),
                      let url = try? await p.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL {
                texts.append(url.absoluteString)
            } else if p.hasItemConformingToTypeIdentifier(UTType.plainText.identifier),
                      let s = try? await p.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String {
                texts.append(s)
            }
        }

        if !files.isEmpty || !texts.isEmpty {
            let defaults = UserDefaults(suiteName: APP_GROUP_ID)
            defaults?.set(["title": "", "texts": texts, "files": files], forKey: "share-target-data")
            defaults?.synchronize()
        }

        await MainActor.run {
            if self.openMainApp() {
                self.extensionContext?.completeRequest(returningItems: nil)
            } else {
                // 本体を開けなかったときは、自分で開いてもらう(開いた時点で写真が届く)
                self.label.text = "受け取りました。\nおつかいAIを開くと続きが始まります。"
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.8) {
                    self.extensionContext?.completeRequest(returningItems: nil)
                }
            }
        }
    }

    // 写真は URL・UIImage・Data のどれで来ることもある
    private func loadImage(_ p: NSItemProvider) async -> UIImage? {
        guard let item = try? await p.loadItem(forTypeIdentifier: UTType.image.identifier) else { return nil }
        if let img = item as? UIImage { return img }
        if let url = item as? URL, let data = try? Data(contentsOf: url) { return UIImage(data: data) }
        if let data = item as? Data { return UIImage(data: data) }
        return nil
    }

    // 長辺1280pxのJPEGにして data URL にする(App Group に置ける大きさにするため)
    private func jpegDataURL(_ image: UIImage) -> String? {
        let maxSide: CGFloat = 1280
        let s = min(1, maxSide / max(image.size.width, image.size.height))
        let size = CGSize(width: floor(image.size.width * s), height: floor(image.size.height * s))
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1
        let resized = UIGraphicsImageRenderer(size: size, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
        guard let jpeg = resized.jpegData(compressionQuality: 0.85) else { return nil }
        return "data:image/jpeg;base64," + jpeg.base64EncodedString()
    }

    // 共有拡張から本体アプリを開く。拡張からは UIApplication.open を直接呼べないので、
    // レスポンダーチェーンで見つけた UIApplication に Objective-C のメッセージとして送る。
    // うまくいかなければ false を返し、利用者に本体を開いてもらう(開いた瞬間に写真が届く)。
    private func openMainApp() -> Bool {
        let sel = NSSelectorFromString("openURL:options:completionHandler:")
        var responder: UIResponder? = self
        while let r = responder {
            if r.isKind(of: UIApplication.self), r.responds(to: sel) {
                typealias OpenFn = @convention(c) (AnyObject, Selector, NSURL, NSDictionary, (@convention(block) (Bool) -> Void)?) -> Void
                let fn = unsafeBitCast(r.method(for: sel), to: OpenFn.self)
                fn(r, sel, APP_URL as NSURL, NSDictionary(), nil)
                return true
            }
            responder = r.next
        }
        return false
    }
}
