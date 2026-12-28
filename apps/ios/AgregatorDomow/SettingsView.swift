import SwiftUI

struct SettingsView: View {
    @AppStorage(API.addressKey) private var address = API.defaultAddress
    @State private var portals: [PortalInfo] = []
    @State private var error: String?
    @State private var checking = false

    var body: some View {
        Form {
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
