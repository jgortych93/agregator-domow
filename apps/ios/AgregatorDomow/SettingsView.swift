import SwiftUI

/// Motyw aplikacji: domyślnie jak w systemie.
enum AppTheme: String, CaseIterable {
    case system, light, dark

    static let key = "theme"

    var label: String {
        switch self {
        case .system: "Jak w systemie"
        case .light: "Jasny"
        case .dark: "Ciemny"
        }
    }

    // ustawiane na oknie: obejmuje też arkusze i alerty, a powrót do systemowego działa od razu
    @MainActor func apply() {
        let style: UIUserInterfaceStyle = switch self {
        case .system: .unspecified
        case .light: .light
        case .dark: .dark
        }
        for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
            for window in scene.windows { window.overrideUserInterfaceStyle = style }
        }
    }
}

struct SettingsView: View {
    @AppStorage(AppTheme.key) private var theme = AppTheme.system
    @AppStorage(API.addressKey) private var address = API.defaultAddress
    @State private var portals: [PortalInfo] = []
    @State private var error: String?
    @State private var checking = false

    var body: some View {
        Form {
            Section("Wygląd") {
                Picker("Motyw", selection: $theme) {
                    ForEach(AppTheme.allCases, id: \.self) { Text($0.label) }
                }
            }
            Section {
                TextField("Adres", text: $address)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.URL)
                Button("Sprawdź połączenie") { Task { await check() } }.disabled(checking)
            } header: {
                Text("Serwer")
            } footer: {
                Text("W symulatorze zostaw \(API.defaultAddress). Aplikacja serwera musi działać na komputerze.")
            }
            ErrorText(message: error)
            if !portals.isEmpty {
                Section("Połączono") {
                    ForEach(portals) { portal in
                        LabeledContent(portal.label, value: state(portal))
                    }
                }
            }
        }
        .navigationTitle("Ustawienia")
        .task { await check() }
    }

    private func state(_ portal: PortalInfo) -> String {
        if !portal.enabled { return "wyłączony" }
        return portal.blockedAt == nil ? "włączony" : "zablokował dostęp"
    }

    private func check() async {
        checking = true
        defer { checking = false }
        do {
            portals = try await API.current.get("/api/sources")
            error = nil
        } catch {
            portals = []
            self.error = explain(error)
        }
    }
}
