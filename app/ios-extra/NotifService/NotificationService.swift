import UserNotifications

// リッチ通知: payload の image_url(商品画像)をダウンロードして通知に添付する。
class NotificationService: UNNotificationServiceExtension {
    var contentHandler: ((UNNotificationContent) -> Void)?
    var best: UNMutableNotificationContent?

    override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
        self.contentHandler = contentHandler
        best = request.content.mutableCopy() as? UNMutableNotificationContent
        guard let best = best,
              let urlStr = request.content.userInfo["image_url"] as? String,
              let url = URL(string: urlStr) else {
            contentHandler(best ?? request.content); return
        }
        URLSession.shared.downloadTask(with: url) { tmp, _, _ in
            if let tmp = tmp {
                let ext = (urlStr as NSString).pathExtension.isEmpty ? "jpg" : (urlStr as NSString).pathExtension
                let dst = tmp.deletingPathExtension().appendingPathExtension(ext)
                try? FileManager.default.moveItem(at: tmp, to: dst)
                if let att = try? UNNotificationAttachment(identifier: "img", url: dst, options: nil) {
                    best.attachments = [att]
                }
            }
            contentHandler(best)
        }.resume()
    }

    override func serviceExtensionTimeWillExpire() {
        if let h = contentHandler, let b = best { h(b) }
    }
}
