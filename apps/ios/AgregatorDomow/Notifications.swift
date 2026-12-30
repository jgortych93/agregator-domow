import Foundation
import UserNotifications

/// Powiadomienia lokalne o zmianach w zapisanych ofertach. Wysyła je sama aplikacja, więc tylko gdy działa.
final class Notifications: NSObject, UNUserNotificationCenterDelegate {
    static let shared = Notifications()
    private let key = "notifiedChange"

    func start() {
        UNUserNotificationCenter.current().delegate = self
    }

    /// Jedno powiadomienie o wszystkim, o czym jeszcze nie było.
    func announce(_ changes: [Change]) async {
        let last = UserDefaults.standard.integer(forKey: key)
        let fresh = changes.filter { $0.id > last }
        guard let newest = fresh.map(\.id).max() else { return }
        let center = UNUserNotificationCenter.current()
        guard (try? await center.requestAuthorization(options: [.alert, .sound])) == true else { return }
        let content = UNMutableNotificationContent()
        content.title = fresh.count == 1 ? "Zmiana w zapisanej ofercie" : "Zmiany w zapisanych ofertach: \(fresh.count)"
        content.body = fresh.prefix(3).map { "\($0.title): \($0.text)" }.joined(separator: "\n")
        content.sound = .default
        do {
            try await center.add(UNNotificationRequest(identifier: "change-\(newest)", content: content, trigger: nil))
            UserDefaults.standard.set(newest, forKey: key)
        } catch {
            // zmiany i tak widać na liście w aplikacji
        }
    }

    /// Bez tego iOS nie pokazuje powiadomień, gdy aplikacja jest na wierzchu.
    func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        [.banner, .sound]
    }
}
