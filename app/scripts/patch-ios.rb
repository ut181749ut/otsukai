# `npx cap add ios` で作った Xcode プロジェクトに、共有拡張(ShareExtension)と App Group を足す。
# 何度実行しても1回分だけ足す。使い方: ruby scripts/patch-ios.rb   (gem install xcodeproj が必要)
require "xcodeproj"
require "fileutils"
require "json"

APP_ID = "io.github.ut181749ut.otsukai"
EXT_ID = "#{APP_ID}.ShareExtension"
NOTIF_ID = "#{APP_ID}.NotifService"
URL_SCHEME = "otsukai"
API_BASE = (ENV["OTSUKAI_API"] || "https://otsukai-ai.saifuban-app.workers.dev").sub(%r{/+$}, "")

root = File.expand_path("..", __dir__)
ios = File.join(root, "ios", "App")
proj_path = File.join(ios, "App.xcodeproj")
project = Xcodeproj::Project.open(proj_path)
app = project.targets.find { |t| t.name == "App" } or abort "App ターゲットが見つかりません"

# 1. ファイルを置く
FileUtils.mkdir_p(File.join(ios, "ShareExtension"))
# ShareViewController は受け箱APIのURLを埋め込んでからコピー
sv = File.read(File.join(root, "ios-extra", "ShareExtension", "ShareViewController.swift")).gsub("__OTSUKAI_API__", API_BASE)
File.write(File.join(ios, "ShareExtension", "ShareViewController.swift"), sv)
%w[Info.plist ShareExtension.entitlements].each do |f|
  FileUtils.cp(File.join(root, "ios-extra", "ShareExtension", f), File.join(ios, "ShareExtension", f))
end
FileUtils.cp(File.join(root, "ios-extra", "App.entitlements"), File.join(ios, "App", "App.entitlements"))
# リッチ通知(写真)用の Notification Service Extension
FileUtils.mkdir_p(File.join(ios, "NotifService"))
%w[NotificationService.swift Info.plist].each do |f|
  FileUtils.cp(File.join(root, "ios-extra", "NotifService", f), File.join(ios, "NotifService", f))
end

# 本体アプリ: 起動時に端末IDを App Group と Preferences(標準UserDefaults)の両方へ書く。
# 共有拡張は App Group を読む。Capacitor Preferences は標準UserDefaults の
# "CapacitorStorage.<key>" を読む。両方に同じ値を入れておけば、アプリと拡張のIDが必ず一致する。
# 既存の AppDelegate.swift に差し込む(新規ファイルを足さないのでコンパイル漏れが起きない)。
appdelegate = File.join(ios, "App", "AppDelegate.swift")
src = File.read(appdelegate)
unless src.include?("import UserNotifications")
  src = src.sub(/(import Capacitor\n)/, "\\1import UserNotifications\nimport SafariServices\n")
  File.write(appdelegate, src)
end

# 「買う」: otsukai://go?u=<商品URL> を受けたら、公式アプリがあればそれで開き、
# 無ければ外の Safari ではなくアプリ内ブラウザ(SFSafariViewController)で開く。
src = File.read(appdelegate)
unless src.include?("otsukai://go")
  handler = <<~SWIFT

        // おつかい: 「買う」の遷移。公式アプリ優先、無ければアプリ内ブラウザ(外のSafariには飛ばさない)
        if url.scheme == "otsukai", url.host == "go",
           let __c = URLComponents(url: url, resolvingAgainstBaseURL: false),
           let __u = __c.queryItems?.first(where: { $0.name == "u" })?.value,
           let __real = URL(string: __u) {
            UIApplication.shared.open(__real, options: [.universalLinksOnly: true]) { ok in
                if !ok {
                    DispatchQueue.main.async {
                        let __vc = SFSafariViewController(url: __real)
                        var __top = self.window?.rootViewController
                        while let __p = __top?.presentedViewController { __top = __p }
                        __top?.present(__vc, animated: true)
                    }
                }
            }
            return true
        }
  SWIFT
  if src =~ /(func application\([^)]*open url: URL[^\n]*\{)/
    src = src.sub($1, $1 + handler)
    File.write(appdelegate, src)
    puts "AppDelegate に「買う」遷移を追加しました"
  else
    # open:url メソッドが無ければ丸ごと足す(クラスの最後の } の直前)
    full = <<~SWIFT

      func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
      #{handler}
          return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
      }
    SWIFT
    src = src.sub(/\n\}\s*\z/, "\n" + full + "}\n")
    File.write(appdelegate, src)
    puts "AppDelegate に open:url と「買う」遷移を追加しました"
  end
end
unless src.include?("otsukai.device")
  snippet = <<~SWIFT

        // おつかい: 端末IDは identifierForVendor を使う。これは同じ開発元のアプリと
        // その共有拡張で必ず同じ値になるので、App Group が無くても一致する。
        // JS は Preferences("otsukai.device")=標準の "CapacitorStorage.otsukai.device" を読む。
        let __ostd = UserDefaults.standard
        let __ocap = "CapacitorStorage.otsukai.device"
        var __oid = UIDevice.current.identifierForVendor?.uuidString ?? ""
        if __oid.isEmpty { __oid = __ostd.string(forKey: __ocap) ?? "" }
        if __oid.isEmpty {
            let __oc = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789")
            __oid = String((0..<24).map { _ in __oc.randomElement()! })
        }
        __ostd.set(__oid, forKey: __ocap)
        UserDefaults(suiteName: "group.#{APP_ID}")?.set(__oid, forKey: "otsukai.device")
        // 通知に「買う」ボタンを出すためのカテゴリ登録
        let __buy = UNNotificationAction(identifier: "buy", title: "買う", options: [.foreground])
        let __cat = UNNotificationCategory(identifier: "FOUND", actions: [__buy], intentIdentifiers: [], options: [])
        UNUserNotificationCenter.current().setNotificationCategories([__cat])
        // 登録済みカテゴリ数を Preferences(標準)に書く。JS の診断ver行(Cat)で確認用。
        UNUserNotificationCenter.current().getNotificationCategories { __cs in
            __ostd.set(String(__cs.count), forKey: "CapacitorStorage.otsukai.catcount")
        }
  SWIFT
  if src =~ /(func application\([^)]*didFinishLaunchingWithOptions[^\n]*\{)/
    src = src.sub($1, $1 + "\n" + snippet)
    File.write(appdelegate, src)
    puts "AppDelegate に端末ID共有を追加しました"
  else
    abort "AppDelegate の didFinishLaunchingWithOptions が見つかりません"
  end
end

# 「買う」カテゴリを毎回のアクティブ化でも登録し直す(何かに消されても復活する)。
# あわせて登録済みカテゴリ数を Preferences(標準)に書き、JS の診断ver行で確認できるようにする。
src = File.read(appdelegate)
unless src.include?("otsukai.recat")
  recat = <<~SWIFT

        // おつかい: 「買う」カテゴリを毎回登録し直す(消されても復活)。otsukai.recat
        let __rbuy = UNNotificationAction(identifier: "buy", title: "買う", options: [.foreground])
        let __rcat = UNNotificationCategory(identifier: "FOUND", actions: [__rbuy], intentIdentifiers: [], options: [])
        UNUserNotificationCenter.current().setNotificationCategories([__rcat])
        UNUserNotificationCenter.current().getNotificationCategories { __cs in
            UserDefaults.standard.set(String(__cs.count), forKey: "CapacitorStorage.otsukai.catcount")
        }
  SWIFT
  if src =~ /(func applicationDidBecomeActive\([^)]*\)[^\n{]*\{)/
    src = src.sub($1, $1 + recat)
    File.write(appdelegate, src)
    puts "applicationDidBecomeActive にカテゴリ再登録を追加しました"
  else
    puts "警告: applicationDidBecomeActive が見つからず、カテゴリ再登録を追加できませんでした"
  end
end

# 本体アプリ: APNs トークンを Capacitor のプッシュプラグインへ転送するメソッドを足す。
# これが無いと register() しても registration イベントが発火しない(トークンがプラグインに届かない)。
src = File.read(appdelegate)
unless src.include?("didRegisterForRemoteNotificationsWithDeviceToken")
  methods = <<~SWIFT

      func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
          NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
      }

      func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
          NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
      }
  SWIFT
  if src =~ /(var window: UIWindow\?\n)/
    src = src.sub($1, $1 + methods)
    File.write(appdelegate, src)
    puts "AppDelegate に APNs トークン転送を追加しました"
  else
    abort "AppDelegate の window プロパティが見つかりません"
  end
end

# 2. 本体アプリ: App Group と URL スキーム(otsukai://)
app.build_configurations.each do |c|
  c.build_settings["CODE_SIGN_ENTITLEMENTS"] = "App/App.entitlements"
  c.build_settings["PRODUCT_BUNDLE_IDENTIFIER"] = APP_ID
  # Capacitor のプラグインが実行時に登録されるように(クラスが削られないようにする)
  c.build_settings["OTHER_LDFLAGS"] = ["$(inherited)", "-ObjC"]
end
plist_path = File.join(ios, "App", "Info.plist")
plist = Xcodeproj::Plist.read_from_path(plist_path)
types = plist["CFBundleURLTypes"] ||= []
unless types.any? { |t| (t["CFBundleURLSchemes"] || []).include?(URL_SCHEME) }
  types << { "CFBundleURLName" => APP_ID, "CFBundleURLSchemes" => [URL_SCHEME] }
end
plist["CFBundleDisplayName"] = "おつかいAI"
# 写真入力(<input type="file" accept="image/*">)で「写真を撮る」を選ぶとWebViewがカメラを使う。
# NSCameraUsageDescription が無いと iOS がアプリを即クラッシュさせる(審査でのクラッシュ原因)。
plist["NSCameraUsageDescription"] = "商品を撮影して、同じ商品をネット通販から探すために使います。"
plist["NSPhotoLibraryUsageDescription"] = "選んだ写真の商品を、ネット通販から探すために使います。"
# HTTPS しか使わないので輸出コンプライアンスは免除。これでアップロードのたびに暗号化の質問が出ない
plist["ITSAppUsesNonExemptEncryption"] = false
Xcodeproj::Plist.write_to_path(plist, plist_path)

# アプリアイコン: cap add ios が入れるデフォルトの仮アイコンを、おつかいAIの黄色ロゴ(1024)に差し替える。
# 単一サイズ(1024)の AppIcon 形式(Xcode 14+)。既存の png を消してから1枚だけ置く。
appicon_dir = File.join(ios, "App", "Assets.xcassets", "AppIcon.appiconset")
if File.directory?(appicon_dir)
  Dir.glob(File.join(appicon_dir, "*.png")).each { |f| File.delete(f) }
  FileUtils.cp(File.join(root, "ios-extra", "AppIcon-1024.png"), File.join(appicon_dir, "AppIcon-1024.png"))
  File.write(File.join(appicon_dir, "Contents.json"), JSON.pretty_generate(
    "images" => [{ "filename" => "AppIcon-1024.png", "idiom" => "universal", "platform" => "ios", "size" => "1024x1024" }],
    "info" => { "author" => "xcode", "version" => 1 }
  ))
  puts "アプリアイコンを差し替えました"
else
  puts "警告: AppIcon.appiconset が見つからず、アイコンを差し替えられませんでした(#{appicon_dir})"
end

# 3. 共有拡張のターゲット
if project.targets.any? { |t| t.name == "ShareExtension" }
  puts "ShareExtension は追加済み"
else
  deploy = app.build_configurations.first.build_settings["IPHONEOS_DEPLOYMENT_TARGET"] || "15.0"
  ext = project.new_target(:app_extension, "ShareExtension", :ios, deploy)

  group = project.main_group.find_subpath("ShareExtension", true)
  group.set_source_tree("<group>")
  group.set_path("ShareExtension")
  src = group.new_reference("ShareViewController.swift")
  group.new_reference("Info.plist")
  group.new_reference("ShareExtension.entitlements")
  ext.add_file_references([src])

  version = app.build_configurations.first.build_settings["MARKETING_VERSION"] || "1.0"
  build = app.build_configurations.first.build_settings["CURRENT_PROJECT_VERSION"] || "1"
  ext.build_configurations.each do |c|
    s = c.build_settings
    s["PRODUCT_BUNDLE_IDENTIFIER"] = EXT_ID
    s["PRODUCT_NAME"] = "$(TARGET_NAME)"
    s["INFOPLIST_FILE"] = "ShareExtension/Info.plist"
    s["GENERATE_INFOPLIST_FILE"] = "YES"
    s["INFOPLIST_KEY_CFBundleDisplayName"] = "おつかいAI"
    s["CODE_SIGN_ENTITLEMENTS"] = "ShareExtension/ShareExtension.entitlements"
    s["SWIFT_VERSION"] = "5.0"
    s["TARGETED_DEVICE_FAMILY"] = "1,2"
    s["MARKETING_VERSION"] = version
    s["CURRENT_PROJECT_VERSION"] = build
    s["SKIP_INSTALL"] = "YES"
    s["LD_RUNPATH_SEARCH_PATHS"] = ["$(inherited)", "@executable_path/Frameworks", "@executable_path/../../Frameworks"]
    s["APPLICATION_EXTENSION_API_ONLY"] = "YES"
    s["CODE_SIGN_STYLE"] = "Automatic"
  end

  # 本体アプリに埋め込む
  app.add_dependency(ext)
  embed = app.new_copy_files_build_phase("Embed Foundation Extensions")
  embed.dst_subfolder_spec = "13" # PlugIns
  bf = embed.add_file_reference(ext.product_reference)
  bf.settings = { "ATTRIBUTES" => ["RemoveHeadersOnCopy"] }
  puts "ShareExtension を追加しました"
end

# 3b. 通知サービス拡張のターゲット(通知に写真を出す)
if project.targets.any? { |t| t.name == "NotifService" }
  puts "NotifService は追加済み"
else
  deploy = app.build_configurations.first.build_settings["IPHONEOS_DEPLOYMENT_TARGET"] || "15.0"
  nse = project.new_target(:app_extension, "NotifService", :ios, deploy)

  ngroup = project.main_group.find_subpath("NotifService", true)
  ngroup.set_source_tree("<group>")
  ngroup.set_path("NotifService")
  nsrc = ngroup.new_reference("NotificationService.swift")
  ngroup.new_reference("Info.plist")
  nse.add_file_references([nsrc])

  version = app.build_configurations.first.build_settings["MARKETING_VERSION"] || "1.0"
  build = app.build_configurations.first.build_settings["CURRENT_PROJECT_VERSION"] || "1"
  nse.build_configurations.each do |c|
    s = c.build_settings
    s["PRODUCT_BUNDLE_IDENTIFIER"] = NOTIF_ID
    s["PRODUCT_NAME"] = "$(TARGET_NAME)"
    s["INFOPLIST_FILE"] = "NotifService/Info.plist"
    s["GENERATE_INFOPLIST_FILE"] = "YES"
    s["INFOPLIST_KEY_CFBundleDisplayName"] = "おつかいAI"
    s["SWIFT_VERSION"] = "5.0"
    s["TARGETED_DEVICE_FAMILY"] = "1,2"
    s["MARKETING_VERSION"] = version
    s["CURRENT_PROJECT_VERSION"] = build
    s["SKIP_INSTALL"] = "YES"
    s["LD_RUNPATH_SEARCH_PATHS"] = ["$(inherited)", "@executable_path/Frameworks", "@executable_path/../../Frameworks"]
    s["APPLICATION_EXTENSION_API_ONLY"] = "YES"
    s["CODE_SIGN_STYLE"] = "Automatic"
  end

  app.add_dependency(nse)
  embed2 = app.copy_files_build_phases.find { |p| p.name == "Embed Foundation Extensions" } ||
           app.new_copy_files_build_phase("Embed Foundation Extensions")
  embed2.dst_subfolder_spec = "13" # PlugIns
  nbf = embed2.add_file_reference(nse.product_reference)
  nbf.settings = { "ATTRIBUTES" => ["RemoveHeadersOnCopy"] }
  puts "NotifService を追加しました"
end

# 4. スキーム(共有拡張をビルドに含める)
project.save
scheme_path = File.join(proj_path, "xcshareddata", "xcschemes", "App.xcscheme")
if File.exist?(scheme_path)
  scheme = Xcodeproj::XCScheme.new(scheme_path)
  changed = false
  ["ShareExtension", "NotifService"].each do |name|
    t = project.targets.find { |x| x.name == name } or next
    next if scheme.build_action.entries.any? { |e| e.buildable_references.any? { |r| r.target_name == name } }
    scheme.build_action.add_entry(Xcodeproj::XCScheme::BuildAction::Entry.new(t))
    changed = true
  end
  scheme.save! if changed
end
puts "iOS プロジェクトの準備ができました"
