import SwiftUI

/// Zmiany w zapisanych ofertach; wspólne dla dzwoneczka i ekranów grup.
@Observable @MainActor
final class UpdatesModel {
    private(set) var changes: [Change] = []
    private(set) var checking = false
    /// Rośnie po oznaczeniu zmian jako przeczytane, żeby karty pobrały się od nowa.
    private(set) var version = 0

    /// Po otwarciu aplikacji serwer sprawdza zapisane oferty; czekamy i pokazujemy, co się zmieniło.
    func check() async {
        defer { checking = false }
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
        }
    }

    func markSeen() async {
        guard let upTo = changes.map(\.id).max() else { return }
        do {
            try await API.current.perform("POST", "/api/updates/seen", ["upTo": upTo])
            changes = []
            version += 1
        } catch {
            // zostają na liście do następnej próby
        }
    }
}

private struct BellToolbar: ViewModifier {
    @Environment(UpdatesModel.self) private var updates
    @State private var open = false

    func body(content: Content) -> some View {
        content
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button { open = true } label: { bell }
                        .accessibilityLabel(updates.changes.isEmpty
                            ? "Powiadomienia" : "Powiadomienia, nieprzeczytane: \(updates.changes.count)")
                }
            }
            .sheet(isPresented: $open) {
                NavigationStack { ChangesView() }
            }
    }

    private var bell: some View {
        let count = updates.changes.count
        return Image(systemName: "bell")
            .padding(.horizontal, 6)
            .overlay(alignment: .topTrailing) {
                if count > 0 {
                    Text(count > 99 ? "99+" : "\(count)")
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 4)
                        .frame(minWidth: 16, minHeight: 16)
                        .background(.red, in: Capsule())
                        .fixedSize()
                        .offset(x: 3, y: -7)
                }
            }
    }
}

extension View {
    /// Dzwoneczek z licznikiem nieprzeczytanych zmian na pasku ekranu.
    func bellToolbar() -> some View { modifier(BellToolbar()) }
}

struct ChangesView: View {
    @Environment(UpdatesModel.self) private var updates
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        List {
            if updates.checking {
                HStack {
                    ProgressView()
                    Text("Sprawdzam zapisane oferty…")
                }
            }
            ForEach(updates.changes) { change in
                NavigationLink {
                    OfferLoader(id: change.offerId)
                } label: {
                    VStack(alignment: .leading) {
                        Text(change.title).font(.subheadline.weight(.semibold))
                        Text(change.text).font(.caption)
                    }
                }
            }
            if updates.changes.isEmpty && !updates.checking {
                Text("Nie ma nowych zmian.").foregroundStyle(.secondary)
            } else if !updates.changes.isEmpty {
                Button("Oznacz jako przeczytane") { Task { await updates.markSeen() } }
            }
        }
        .navigationTitle("Zmiany w ofertach")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) { Button("Gotowe") { dismiss() } }
        }
    }
}
