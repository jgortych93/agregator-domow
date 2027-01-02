import SwiftUI

/// Ekran oferty, gdy znamy tylko jej numer, np. z powiadomienia.
struct OfferLoader: View {
    let id: Int
    @State private var offer: Offer?
    @State private var error: String?

    var body: some View {
        Group {
            if let offer {
                OfferView(offer: offer)
            } else if let error {
                List { ErrorText(message: error) }
            } else {
                ProgressView()
            }
        }
        .task {
            do {
                offer = try await API.current.get("/api/offers/\(id)")
            } catch {
                self.error = explain(error)
            }
        }
    }
}

struct OfferView: View {
    @State var offer: Offer
    @State private var note = ""
    @State private var groups: [OfferGroup] = []
    @State private var details: OfferDetails?
    @State private var loadingDetails = false
    @State private var error: String?
    @State private var located: Located?

    private var geo: Geo? { located?.geo ?? offer.geo }

    var body: some View {
        List {
            ErrorText(message: error)
            Section {
                Photo(path: offer.image)
                    .frame(maxWidth: .infinity, minHeight: 220, maxHeight: 220)
                    .clipped()
                    .listRowInsets(EdgeInsets())
                Text(offer.title).font(.headline)
                Text(money(offer.price)).font(.title3.bold())
                if !facts(offer).isEmpty { Text(facts(offer)) }
                if let location = offer.location { Text(location).foregroundStyle(.secondary) }
                ForEach(offer.links, id: \.url) { link in
                    if let url = URL(string: link.url) {
                        Link("Otwórz w \(portalName(link.source))", destination: url)
                    }
                }
            }
            Section("Położenie") {
                if let geo {
                    let place = [geo.street, offer.location ?? located?.location].compactMap { $0 }.joined(separator: ", ")
                    if !place.isEmpty { Text(place) }
                    OfferMap(offer: offer, geo: geo)
                        .id("\(geo.lat),\(geo.lon)")
                        .frame(height: 240)
                        .listRowInsets(EdgeInsets())
                    Text(geo.fromLocality ? "Punkt orientacyjny: z innych ofert z tej miejscowości."
                        : geo.street == nil ? "Ogłoszenie nie podaje ulicy, więc punkt oznacza miejscowość."
                        : "Punkt podany przez portal, zwykle przybliżony.")
                        .font(.caption).foregroundStyle(.secondary)
                } else if located == nil {
                    ProgressView()
                } else {
                    Text("Ogłoszenie nie podaje położenia.").foregroundStyle(.secondary)
                }
                ForEach(located?.notes ?? [], id: \.self) { Text($0).font(.caption).foregroundStyle(.secondary) }
            }
            Section("Status") {
                ForEach(OfferStatus.allCases) { status in
                    Button {
                        Task { await setStatus(offer.status == status.rawValue ? nil : status) }
                    } label: {
                        HStack {
                            Text(status.label).foregroundStyle(status.color)
                            Spacer()
                            if offer.status == status.rawValue { Image(systemName: "checkmark") }
                        }
                    }
                }
            }
            Section("Notatka") {
                TextField("Np. ten ok, ale trochę za drogi", text: $note, axis: .vertical)
                    .onChange(of: note) { _, text in
                        if text.count > 200 { note = String(text.prefix(200)) }
                    }
                if note != (offer.note ?? "") {
                    Button("Zapisz notatkę") { Task { await saveNote() } }
                }
            }
            Section("Opis") {
                if let details {
                    if let text = details.description { Text(text) }
                    ForEach(details.notes, id: \.self) { Text($0).font(.caption).foregroundStyle(.secondary) }
                } else if loadingDetails {
                    ProgressView()
                } else {
                    Button("Pokaż opis ogłoszenia") { Task { await loadDetails() } }
                }
            }
            Section("Dodaj do grupy") {
                if groups.isEmpty { Text("Grupę utworzysz w zakładce Grupy.").foregroundStyle(.secondary) }
                ForEach(groups) { group in
                    Button {
                        Task { await add(to: group.id) }
                    } label: {
                        HStack {
                            Text(group.path)
                            Spacer()
                            if offer.groupIds.contains(group.id) { Image(systemName: "checkmark") }
                        }
                    }
                    .disabled(offer.groupIds.contains(group.id))
                }
            }
        }
        .navigationTitle("Oferta")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            note = offer.note ?? ""
            do {
                groups = try await API.current.get("/api/groups")
                located = try await API.current.send("POST", "/api/offers/\(offer.id)/location")
            } catch {
                self.error = explain(error)
            }
        }
    }

    private func attempt(_ work: () async throws -> Void) async {
        do {
            try await work()
            error = nil
        } catch {
            self.error = explain(error)
        }
    }

    private func setStatus(_ status: OfferStatus?) async {
        await attempt {
            // słownik z wartością opcjonalną koduje brak statusu jako null, a serwer go wymaga
            try await API.current.perform("PUT", "/api/offers/\(offer.id)/status", ["status": status?.rawValue])
            offer.status = status?.rawValue
        }
    }

    private func saveNote() async {
        await attempt {
            let text = note.trimmingCharacters(in: .whitespacesAndNewlines)
            try await API.current.perform("PUT", "/api/offers/\(offer.id)/note", ["note": text])
            offer.note = text.isEmpty ? nil : text
            note = text
        }
    }

    private func loadDetails() async {
        loadingDetails = true
        await attempt { details = try await API.current.send("POST", "/api/offers/\(offer.id)/details") }
        loadingDetails = false
    }

    private func add(to groupId: Int) async {
        await attempt {
            try await API.current.perform("POST", "/api/groups/\(groupId)/items", ["offerId": offer.id])
            offer.groupIds.append(groupId)
        }
    }
}
