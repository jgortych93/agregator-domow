import SwiftUI

/// Wklejony link trafia do grupy od razu; potem szukamy tego domu na pozostałych portalach.
struct AddLinkView: View {
    let groupId: Int
    @Environment(\.dismiss) private var dismiss
    @State private var link = ""
    @State private var step: String?
    @State private var message: String?
    @State private var result: Elsewhere?
    @State private var toMerge: Candidate?
    @State private var error: String?

    var body: some View {
        Form {
            Section {
                TextField("Link z Otodom, OLX, Gratki lub Adresowo", text: $link)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.URL)
                PasteButton(payloadType: String.self) { strings in
                    let text = strings.first ?? ""
                    Task { @MainActor in link = text }
                }
                Button("Dodaj z linku") { Task { await add() } }
                    .disabled(link.isEmpty || step != nil)
            }
            if let message { Text(message) }
            if let step {
                HStack {
                    ProgressView()
                    Text(step)
                }
            }
            ErrorText(message: error)
            if let result {
                Section {
                    if !result.merged.isEmpty {
                        Text("Połączono z ogłoszeniem w: \(result.merged.map(portalName).joined(separator: ", ")).")
                    }
                    ForEach(result.notes, id: \.self) { Text($0).font(.caption).foregroundStyle(.secondary) }
                }
                if !result.candidates.isEmpty {
                    Section("Czy to ten sam dom? Dołącz tylko pewne.") {
                        ForEach(result.candidates) { candidate in
                            row(candidate)
                        }
                    }
                }
            }
        }
        .navigationTitle("Dodaj z linku")
        .toolbar {
            ToolbarItem(placement: .confirmationAction) { Button("Gotowe") { dismiss() } }
        }
        .confirmationDialog("Połączyć te oferty? Nie da się tego cofnąć.",
                            isPresented: Binding(get: { toMerge != nil }, set: { if !$0 { toMerge = nil } }),
                            titleVisibility: .visible, presenting: toMerge) { candidate in
            Button("To ten sam dom") { Task { await merge(candidate) } }
        }
    }

    private func row(_ candidate: Candidate) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            if let first = candidate.links.first, let url = URL(string: first.url) {
                Link(destination: url) { summary(candidate) }.foregroundStyle(.primary)
            } else {
                summary(candidate)
            }
            HStack {
                ForEach(candidate.links, id: \.url) { link in
                    if let url = URL(string: link.url) {
                        Link(portalName(link.source), destination: url).font(.caption)
                    }
                }
            }
            HStack {
                Button("To ten sam") { toMerge = candidate }
                Spacer()
                Button("Pomiń") { result?.candidates.removeAll { $0.id == candidate.id } }
                    .foregroundStyle(.secondary)
            }
        }
        // bez tego dotknięcie wiersza uruchamia wszystkie przyciski naraz
        .buttonStyle(.borderless)
    }

    private func summary(_ candidate: Candidate) -> some View {
        HStack(alignment: .top) {
            Thumbnail(path: candidate.imageUrl)
            VStack(alignment: .leading) {
                Text(candidate.title).font(.subheadline)
                Text(money(candidate.price)).font(.caption)
            }
        }
    }

    private func add() async {
        error = nil
        result = nil
        message = nil
        step = "Pobieram ogłoszenie…"
        defer { step = nil }
        do {
            let url = link.trimmingCharacters(in: .whitespacesAndNewlines)
            let added: Added = try await API.current.send("POST", "/api/groups/\(groupId)/items/from-link", ["url": url])
            message = added.alreadyThere ? "Ta oferta jest już w grupie: \(added.title)" : "Dodano: \(added.title)"
            link = ""
            step = "Szukam na pozostałych portalach, to może potrwać do minuty…"
            result = try await API.current.send("POST", "/api/offers/\(added.offerId)/elsewhere")
        } catch {
            self.error = explain(error)
        }
    }

    private func merge(_ candidate: Candidate) async {
        guard let current = result else { return }
        do {
            let merged: Merged = try await API.current.send(
                "POST", "/api/offers/\(current.offerId)/merge", ["otherId": candidate.offerId])
            // z jednego portalu dołączamy jedno ogłoszenie, więc pozostałe propozycje z niego znikają
            let taken = Set(candidate.links.map(\.source))
            result?.offerId = merged.offerId
            result?.merged = Array(Set(current.merged).union(taken)).sorted()
            result?.candidates.removeAll { other in other.links.contains { taken.contains($0.source) } }
        } catch {
            self.error = explain(error)
        }
    }
}
