import UIKit
import PhotosUI
import UniformTypeIdentifiers
import ImageIO
import Capacitor
import CapacitorBackgroundRunner

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        BackgroundRunnerPlugin.registerBackgroundTask()
        BackgroundRunnerPlugin.handleApplicationDidFinishLaunching(launchOptions: launchOptions)
        return true
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        // Called when the app was launched with a url. Feel free to add additional processing here,
        // but if you want the App API to support tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        // Called when the app was launched with an activity, including Universal Links.
        // Feel free to add additional processing here, but if you want the App API to support
        // tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }

}

import LocalAuthentication
import Security

class WalletBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(WalletAuthPlugin())
        bridge?.registerPluginInstance(BulletinPhotoPlugin())
    }
}

@objc(WalletAuthPlugin)
public class WalletAuthPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "WalletAuthPlugin"
    public let jsName = "WalletAuth"
    public let pluginMethods = [CAPPluginMethod(name: "key", returnType: CAPPluginReturnPromise)]

    @objc func key(_ call: CAPPluginCall) {
        let ctx = LAContext()
        ctx.localizedReason = "فتح محفظة صرّاف"
        guard ctx.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) else {
            call.reject("biometric_unavailable")
            return
        }
        let input = call.getString("key")
        let account = input == nil ? call.getString("wrapped") : UUID().uuidString
        guard let account = account, UUID(uuidString: account) != nil else { call.reject("missing"); return }
        var query: [String: Any] = [kSecClass as String:kSecClassGenericPassword,
           kSecAttrService as String:"sarraf.wallet.42",kSecAttrAccount as String:account]
        if let text = input, let bytes = Data(base64Encoded:text), bytes.count == 32 {
            guard let auth = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly,
                        .biometryCurrentSet, nil) else { call.reject("lock"); return }
            query[kSecAttrAccessControl as String] = auth
            query[kSecValueData as String] = bytes
            guard SecItemAdd(query as CFDictionary,nil) == errSecSuccess else { call.reject("lock");return }
            query.removeValue(forKey:kSecAttrAccessControl as String)
            query.removeValue(forKey:kSecValueData as String)
        }
        let request = query.merging([kSecReturnData as String:true,kSecUseAuthenticationContext as String:ctx]){_, new in new}
        DispatchQueue.global(qos:.userInitiated).async {
            var response:CFTypeRef?
            guard SecItemCopyMatching(request as CFDictionary,&response) == errSecSuccess,
                  let bytes = response as? Data, bytes.count == 32 else { call.reject("locked");return }
            if input != nil {call.resolve(["wrapped":account])}
            else {call.resolve(["key":bytes.base64EncodedString()])}
        }
    }
}

// The system picker grants this plugin access only to the chosen bulletin.
// Return oriented, size-bounded pixels as PNG without the original file metadata.
@objc(BulletinPhotoPlugin)
public final class BulletinPhotoPlugin: CAPPlugin, CAPBridgedPlugin, PHPickerViewControllerDelegate {
    public let identifier = "BulletinPhotoPlugin"
    public let jsName = "BulletinPhoto"
    public let pluginMethods = [CAPPluginMethod(name: "pick", returnType: CAPPluginReturnPromise)]
    private var pending: CAPPluginCall?

    @objc func pick(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let host = self.bridge?.viewController, host.presentedViewController == nil, self.pending == nil else {
                call.reject("picker_unavailable")
                return
            }
            var config = PHPickerConfiguration()
            config.filter = .images
            config.selectionLimit = 1
            config.preferredAssetRepresentationMode = .current
            let picker = PHPickerViewController(configuration: config)
            picker.delegate = self
            self.pending = call
            host.present(picker, animated: true)
        }
    }

    public func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard let call = pending else { return }
        pending = nil
        guard let provider = results.first?.itemProvider else {
            call.resolve(["cancelled": true])
            return
        }
        provider.loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { url, _ in
            guard let url = url,
                  let source = CGImageSourceCreateWithURL(url as CFURL, nil),
                  let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
                  let w = props[kCGImagePropertyPixelWidth] as? Int,
                  let h = props[kCGImagePropertyPixelHeight] as? Int, w > 0, h > 0, w <= 16000, h <= 16000 else {
                call.reject("invalid_image")
                return
            }
            let limit = min(3350, Int(Double(max(w,h)) * min(1.0, 1440.0 / Double(min(w,h)))))
            let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: limit]
            guard let bitmap = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
                  let data = UIImage(cgImage: bitmap).pngData(), data.count <= 12 * 1024 * 1024 else {
                call.reject("image_too_large")
                return
            }
            call.resolve(["png": data.base64EncodedString()])
        }
    }
}
