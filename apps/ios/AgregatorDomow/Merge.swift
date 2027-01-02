import SwiftUI

/// Ręczne łączenie dwóch ofert: pierwsza wskazana czeka, aż użytkownik wskaże drugą, na dowolnym ekranie.
@Observable
final class MergeModel {
    static let shared = MergeModel()
    var first: Offer?
    /// Rośnie po połączeniu, żeby listy pobrały się od nowa.
    private(set) var version = 0

    func done() {
        first = nil
        version += 1
    }
}

/// Przycisk dla jednej oferty: zaczyna łączenie, odwołuje je albo wskazuje drugą.
struct MergeButton: View {
    let offer: Offer
    @Binding var second: Offer?

    var body: some View {
        if let first = MergeModel.shared.first {
            if first.id == offer.id {
                Button("Anuluj łączenie", systemImage: "xmark") { MergeModel.shared.first = nil }
            } else {
                Button("To ten sam dom", systemImage: "arrow.triangle.merge") { second = offer }
            }
        } else {
            Button("Połącz z inną", systemImage: "arrow.triangle.merge") { MergeModel.shared.first = offer }
        }
    }
}

/// Wiersz nad listą ofert, póki czekamy na wskazanie drugiej.
struct MergeBanner: View {
    var body: some View {
        if let first = MergeModel.shared.first {
            VStack(alignment: .leading, spacing: 6) {
                Text("Łączysz: \(first.title)").font(.subheadline.weight(.semibold))
                Text("Przy drugiej ofercie przesuń wiersz w prawo i wybierz „To ten sam dom” albo zrób to na jej ekranie.")
                    .font(.caption).foregroundStyle(.secondary)
                Button("Anuluj") { MergeModel.shared.first = nil }.buttonStyle(.borderless)
            }
        }
    }
}

extension View {
    /// Łączenie z listy: przesunięcie wiersza w prawo albo przytrzymanie.
    func mergeActions(_ offer: Offer, second: Binding<Offer?>) -> some View {
        swipeActions(edge: .leading) { MergeButton(offer: offer, second: second).tint(.indigo) }
            .contextMenu { MergeButton(offer: offer, second: second) }
    }

    /// Potwierdzenie po wskazaniu drugiej oferty; `merged` dostaje numer tej, która została.
    func mergeSheet(_ second: Binding<Offer?>, merged: @escaping (Int) async -> Void) -> some View {
        sheet(item: second) { offer in
            if let first = MergeModel.shared.first {
                MergeConfirmView(first: first, second: offer, merged: merged)
            }
        }
    }
}

private struct MergeConfirmView: View {
    let first: Offer
    let second: Offer
    let merged: (Int) async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            List {
                ErrorText(message: error)
                ForEach([first, second]) { offer in
                    Section(offer.links.map { portalName($0.source) }.joined(separator: ", ")) {
                        OfferRow(offer: offer)
                    }
                }
                Section {
                    Button("Połącz w jedną") { Task { await merge() } }.disabled(busy)
                } footer: {
                    Text("Zostaną grupy, notatki i ogłoszenia z obu. Gdy obie są w tej samej grupie, zostaje karta pierwszej, a gdy obie mają status, jej status. Tego nie da się cofnąć.")
                }
            }
            .navigationTitle("Ten sam dom?")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Wróć") { dismiss() } }
            }
        }
    }

    private func merge() async {
        busy = true
        do {
            let result: Merged = try await API.current.send("POST", "/api/offers/\(first.id)/merge", ["otherId": second.id])
            // najpierw zamknięcie okna: `done` czyści pierwszą ofertę, z której okno jest zbudowane
            dismiss()
            MergeModel.shared.done()
            await merged(result.offerId)
        } catch {
            self.error = explain(error)
            busy = false
        }
    }
}
