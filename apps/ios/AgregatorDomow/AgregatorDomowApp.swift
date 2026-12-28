import SwiftUI

@main
struct AgregatorDomowApp: App {
    var body: some Scene {
        WindowGroup { RootView() }
    }
}

struct RootView: View {
    @Environment(\.scenePhase) private var scenePhase
    // zmiana wymusza ponowne pobranie danych, np. tych zmienionych przez drugą osobę
    @State private var refresh = 0

    var body: some View {
        TabView {
            NavigationStack { SearchesView(refresh: refresh) }
                .tabItem { Label("Szukaj", systemImage: "magnifyingglass") }
            NavigationStack { GroupsView(refresh: refresh) }
                .tabItem { Label("Grupy", systemImage: "square.stack") }
            NavigationStack { SettingsView() }
                .tabItem { Label("Ustawienia", systemImage: "gearshape") }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { refresh += 1 }
        }
    }
}
