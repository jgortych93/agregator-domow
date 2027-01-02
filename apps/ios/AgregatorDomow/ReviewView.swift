import SwiftUI

/// Działania na ofercie, gdy przeglądamy grupę po kolei.
struct ReviewActions {
    /// „3 z 12” na pasku tytułu.
    let title: String
    let targets: [OfferGroup]
    let changed: (Offer) -> Void
    let unsavedNote: Binding<Bool>
    let remove: () async throws -> Void
    let move: (Int) async throws -> Void
    let decide: (String, Bool) async throws -> Void
    let watch: () async throws -> Void
    let merged: () async -> Void
}

/// Oferty grupy jedna po drugiej, w kolejności z grupy.
struct ReviewView: View {
    let groupId: Int
    @Environment(\.dismiss) private var dismiss
    @State private var items: [Offer] = []
    @State private var groups: [OfferGroup] = []
    @State private var index = 0
    @State private var loaded = false
    @State private var removed = 0
    @State private var moved = 0
    /// Z niezapisaną notatką nie przechodzimy dalej, żeby nie przepadła.
    @State private var unsaved = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            content.toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Zamknij") { dismiss() } }
            }
        }
        .task { await load() }
    }

    @ViewBuilder private var content: some View {
        if !loaded {
            ProgressView()
        } else if index < items.count {
            let offer = items[index]
            OfferView(offer: offer, review: actions(for: offer))
                // nowa oferta albo nowy stan tej samej zaczyna ekran od początku
                .id("\(offer.id)-\(offer.links.count)-\(offer.relisted.count)-\(offer.watchUntil ?? 0)")
                .safeAreaInset(edge: .bottom) { bar }
        } else {
            summary
        }
    }

    private var bar: some View {
        VStack(spacing: 6) {
            if unsaved { Text("Zapisz albo anuluj notatkę, żeby przejść dalej.").font(.caption).foregroundStyle(.secondary) }
            HStack(spacing: 16) {
                Button { index -= 1 } label: { Text("Poprzednia").frame(width: 96) }
                    .buttonStyle(.bordered)
                    .disabled(index == 0 || unsaved)
                ProgressView(value: Double(index + 1), total: Double(items.count))
                // stała szerokość: na ostatniej ofercie inny napis nie przesuwa paska
                Button { index += 1 } label: { Text(index == items.count - 1 ? "Zakończ" : "Następna").frame(width: 96) }
                    .buttonStyle(.borderedProminent)
                    .disabled(unsaved)
            }
        }
        .padding(.horizontal)
        .padding(.vertical, 10)
        .background(.bar)
    }

    private var summary: some View {
        List {
            ErrorText(message: error)
            if error == nil {
                Section {
                    LabeledContent("W grupie", value: "\(items.count)")
                    ForEach(OfferStatus.allCases) { status in
                        LabeledContent(status.label, value: "\(items.filter { $0.status == status.rawValue }.count)")
                    }
                    LabeledContent("Bez statusu", value: "\(items.filter { $0.status == nil }.count)")
                    if removed > 0 { LabeledContent("Usunięte z grupy", value: "\(removed)") }
                    if moved > 0 { LabeledContent("Przeniesione", value: "\(moved)") }
                }
            }
            Section {
                if !items.isEmpty {
                    Button("Od początku") {
                        removed = 0
                        moved = 0
                        index = 0
                    }
                }
                Button("Wróć do grupy") { dismiss() }
            }
        }
        .navigationTitle(items.isEmpty && removed == 0 && moved == 0 ? "Grupa jest pusta" : "To wszystkie oferty")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func actions(for offer: Offer) -> ReviewActions {
        let api = API.current
        return ReviewActions(
            title: "\(index + 1) z \(items.count)",
            targets: groups.filter { $0.id != groupId },
            changed: { new in
                if let at = items.firstIndex(where: { $0.id == new.id }) { items[at] = new }
            },
            unsavedNote: $unsaved,
            remove: {
                try await api.perform("DELETE", "/api/groups/\(groupId)/items/\(offer.id)")
                removed += 1
                drop(offer.id)
            },
            move: { target in
                try await api.perform("POST", "/api/groups/\(groupId)/items/\(offer.id)/move", ["toGroupId": target])
                moved += 1
                drop(offer.id)
            },
            decide: { url, accept in
                try await api.perform("POST", "/api/offers/\(offer.id)/relisted", RelistedDecision(url: url, accept: accept))
                await load()
            },
            watch: {
                try await api.perform("POST", "/api/offers/\(offer.id)/watch")
                await load()
            },
            // wchłonięta oferta znika, więc na tym miejscu jest następna
            merged: {
                unsaved = false
                await load()
            })
    }

    private func drop(_ id: Int) {
        unsaved = false
        items.removeAll { $0.id == id }
    }

    private func load() async {
        do {
            let detail: GroupDetail = try await API.current.get("/api/groups/\(groupId)/items")
            groups = try await API.current.get("/api/groups")
            items = detail.items.map { item in
                var offer = item
                offer.groupIds = [groupId]
                return offer
            }
            error = nil
        } catch {
            self.error = explain(error)
        }
        loaded = true
    }
}
