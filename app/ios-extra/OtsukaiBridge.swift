// 本体アプリ用の小さなプラグイン。共有拡張と同じ端末ID(App Group)をJSに渡す。
// これでアプリが登録するプッシュ先と、拡張がアップロードする端末IDが一致する。
import Foundation
import Capacitor

@objc(OtsukaiBridge)
public class OtsukaiBridge: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "OtsukaiBridge"
    public let jsName = "OtsukaiBridge"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "deviceId", returnType: CAPPluginReturnPromise)
    ]
    private let group = "group.io.github.ut181749ut.otsukai"

    @objc func deviceId(_ call: CAPPluginCall) {
        let d = UserDefaults(suiteName: group)
        if let id = d?.string(forKey: "otsukai.device"), !id.isEmpty {
            call.resolve(["id": id]); return
        }
        let chars = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789")
        let id = String((0..<24).map { _ in chars.randomElement()! })
        d?.set(id, forKey: "otsukai.device")
        call.resolve(["id": id])
    }
}
