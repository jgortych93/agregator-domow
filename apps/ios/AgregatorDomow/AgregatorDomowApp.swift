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
    @State private var updates = UpdatesModel()
    @State private var opened = Opened.shared
    @AppStorage(AppTheme.key) private var theme = AppTheme.system

    var body: some View {
        TabView {
            NavigationStack { SearchesView(refresh: refresh).bellToolbar() }
                .tabItem { Label("Szukaj", systemImage: "magnifyingglass") }
            NavigationStack { GroupsView(refresh: refresh).bellToolbar() }
                .tabItem { Label("Grupy", systemImage: "square.stack") }
            NavigationStack { SettingsView().bellToolbar() }
                .tabItem { Label("Ustawienia", systemImage: "gearshape") }
        }
        .sheet(item: $opened.request) { request in
            NavigationStack {
                if let offerId = request.offerId {
                    OfferLoader(id: offerId)
                        .toolbar {
                            ToolbarItem(placement: .confirmationAction) { Button("Gotowe") { opened.request = nil } }
                        }
                } else {
                    ChangesView()
                }
            }
            .environment(updates)
        }
        .environment(updates)
        .onChange(of: theme, initial: true) { theme.apply() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { refresh += 1 }
        }
        .task(id: refresh) { await updates.check() }
    }
}
