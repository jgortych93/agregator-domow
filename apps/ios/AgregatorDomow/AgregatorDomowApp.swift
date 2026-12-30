import SwiftUI

@main
struct AgregatorDomowApp: App {
    init() {
        Notifications.shared.start()
    }

    var body: some Scene {
        WindowGroup { RootView() }
    }
}

struct RootView: View {
    @Environment(\.scenePhase) private var scenePhase
    // zmiana wymusza ponowne pobranie danych, np. tych zmienionych przez drugą osobę
    @State private var refresh = 0
    @State private var changes: [Change] = []
    @State private var checking = false

    var body: some View {
        TabView {
            NavigationStack { SearchesView(refresh: refresh) }
                .tabItem { Label("Szukaj", systemImage: "magnifyingglass") }
            NavigationStack {
                GroupsView(refresh: refresh, changes: changes, checking: checking) { Task { await markSeen() } }
            }
            .tabItem { Label("Grupy", systemImage: "square.stack") }
            .badge(changes.count)
            NavigationStack { SettingsView() }
                .tabItem { Label("Ustawienia", systemImage: "gearshape") }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { refresh += 1 }
        }
        .task(id: refresh) { await check() }
    }

    /// Po otwarciu aplikacji serwer sprawdza zapisane oferty; czekamy i pokazujemy, co się zmieniło.
    private func check() async {
        do {
            try await API.current.perform("POST", "/api/refresh")
            var updates: Updates
            repeat {
                updates = try await API.current.get("/api/updates")
                changes = updates.changes
                checking = updates.checking
                if checking { try await Task.sleep(for: .seconds(3)) }
            } while checking
            await Notifications.shared.announce(updates.changes)
        } catch {
            // brak serwera zgłaszają same ekrany
            checking = false
        }
    }

    private func markSeen() async {
        guard let upTo = changes.map(\.id).max() else { return }
        try? await API.current.perform("POST", "/api/updates/seen", ["upTo": upTo])
        changes = []
        refresh += 1
    }
}
