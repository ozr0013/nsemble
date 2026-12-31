import AppKit
import Foundation
import NsembleKit
import ServiceManagement
@MainActor enum LiveCheck {
  static func say(_ s: String) { FileHandle.standardError.write(Data(("CHECK " + s + "\n").utf8)) }
  static func ok(_ n: String, _ c: Bool) { say((c ? "PASS " : "FAIL ") + n) }
  static func gate(_ n: String) async { say("GATE " + n); let d = UserDefaults.standard; for _ in 0..<60 { try? await Task.sleep(for: .milliseconds(500)); if d.string(forKey: "gate") == n { return } }; say("TIMEOUT " + n) }
  static func shot(_ n: String) async { NSApp.activate(); try? await Task.sleep(for: .seconds(1)); let w = NSApp.keyWindow ?? NSApp.windows.first { $0.isVisible && $0.canBecomeMain }; say("SHOT \(n) \(w?.windowNumber ?? 0)"); try? await Task.sleep(for: .seconds(4)) }
  static func run(_ app: AppState) async {
    let mode = ProcessInfo.processInfo.environment["MODE"] ?? UserDefaults.standard.string(forKey: "mode") ?? "one"
    say("MODE " + mode)
    let o = OfflineCopy.shared
    if mode == "one" {
      app.serverURLString = "http://localhost:4000"
      await app.login(email: "omar@demo.test", password: "password123"); ok("login \(app.authError ?? "")", app.user != nil)
      ok("unmanaged", !ManagedSettings.shared.policy.isManaged)
      do { try await o.turnOn(session: app.syncSession!); await o.syncNow() } catch { say("ERR turnOn \(error) \(SMAppService.agent(plistName: SyncAgent.plistName).status.rawValue)") }
      ok("agent on, synced \(o.status)", o.isOn && o.status.lastSync != nil)
      let w = (try? await o.workspaces()) ?? []; ok("workspace copied", w.count == 1 && w[0].doc.contains("Launch plan"))
      let e = w.isEmpty ? [] : ((try? await o.events(in: w[0].id)) ?? []); ok("events decode \(e.count)", e.count > 10 && e.map(\.seq) == e.map(\.seq).sorted())
      if let s = app.selectedStore { _ = try? await s.api.postMessage(s.id, text: "after the first copy", toAgentId: nil); await o.syncNow()
        let e2 = (try? await o.events(in: s.id)) ?? []; ok("later events arrive", e2.last?.payload["text"]?.stringValue == "after the first copy") }
      await gate("server-down")
      await o.syncNow(); ok("offline sync reports \(o.status.error ?? "")", o.status.error != nil)
      ok("copy survives offline", ((try? await o.workspaces())?.count ?? 0) == 1)
      say("DONE one"); NSApp.terminate(nil)
    } else if mode == "offline" {
      await app.bootstrap(); try? await Task.sleep(for: .seconds(2))
      ok("starts offline", app.user == nil && app.offlineMessage != nil && app.token != nil)
      ok("copy readable after relaunch", ((try? await o.workspaces())?.count ?? 0) == 1)
      await shot("offline"); say("DONE offline"); NSApp.terminate(nil)
    } else if mode == "forged" {
      ok("defaults write is not policy", !ManagedSettings.shared.policy.isManaged); say("DONE forged"); NSApp.terminate(nil)
    } else {
      let p = ManagedSettings.shared.policy; say("POLICY \(p)")
      ok("profile read", p.isManaged && p.onDeviceModelsOnly && !p.allowWriteScope && !p.allowOfflineCopy)
      ok("signed out of other server", app.token == nil); ok("server locked", app.activeServer == "http://127.0.0.1:4000")
      app.serverURLString = "http://elsewhere.invalid"; ok("typing can't change it", app.activeServer == "http://127.0.0.1:4000")
      await shot("managed-login")
      try? await Task.sleep(for: .seconds(2)); ok("offline copy turned off", !o.isOn)
      await app.login(email: "omar@demo.test", password: "password123"); ok("login to managed server \(app.authError ?? "")", app.user != nil)
      if let s = app.selectedStore { do { _ = try await s.createAgent(name: "x", scopes: ["read", "write"]); ok("write scope refused", false) } catch { ok("write scope refused", true) } }
      do { try await o.turnOn(session: app.syncSession!); ok("offline copy refused", false) } catch { ok("offline copy refused", true) }
      ok("cloud providers hidden", Provider.allCases.filter(p.allows).map(\.rawValue) == ["apple", "coreai"])
      app.open(tab: .console); await shot("managed-console")
      say("DONE managed"); NSApp.terminate(nil)
    }
  }
}
