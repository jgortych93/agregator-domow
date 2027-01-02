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
    /// Ustawione, gdy przeglądamy grupę po kolei.
    var review: ReviewActions? = nil
    @State private var removing = false
    /// Druga oferta do połączenia, gdy wskazano tę.
    @State private var merging: Offer?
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
            mainSection
            alerts
            // przy przeglądaniu po kolei decyzja ma być pod ręką, przed mapą
            if review == nil {
                locationSection
                statusSection
                noteSection
                descriptionSection
                addSection
                mergeSection
            } else {
                statusSection
                noteSection
                locationSection
                descriptionSection
                mergeSection
                groupSection
            }
        }
        .mergeSheet($merging) { kept in await merged(into: kept) }
        .navigationTitle(review?.title ?? "Oferta")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            note = offer.note ?? ""
            do {
                groups = try await API.current.get("/api/groups")
                located = try await API.current.send("POST", "/api/offers/\(offer.id)/location")
                // opis jest z tej samej pobranej strony, więc przy przeglądaniu pokazujemy go od razu
                if review != nil { details = try await API.current.send("POST", "/api/offers/\(offer.id)/details") }
            } catch {
                self.error = explain(error)
            }
        }
        .onChange(of: note != (offer.note ?? "")) { _, changed in review?.unsavedNote.wrappedValue = changed }
    }

    private var mainSection: some View {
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
    }

    @ViewBuilder private var alerts: some View {
        if !offer.gone.isEmpty || !offer.changes.isEmpty {
            Section("Zmiany") {
                if !offer.gone.isEmpty {
                    Text([goneText(offer), offer.watchUntil.map(watchText)].compactMap { $0 }.joined(separator: " · "))
                        .foregroundStyle(.red)
                }
                ForEach(Array(offer.changes.enumerated()), id: \.offset) { _, change in
                    Text(change).foregroundStyle(.orange)
                }
                if let review, watchEnded(offer) {
                    Button("Obserwuj kolejne 30 dni") { Task { await attempt { try await review.watch() } } }
                }
            }
        }
        if let review, !offer.relisted.isEmpty {
            Section("Być może wystawiony ponownie") {
                ForEach(offer.relisted, id: \.url) { found in
                    RelistedRow(offer: offer, found: found) { accept in
                        Task { await attempt { try await review.decide(found.url, accept) } }
                    }
                }
            }
        }
    }

    private var locationSection: some View {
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
    }

    private var statusSection: some View {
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
    }

    private var noteSection: some View {
        Section("Notatka") {
            TextField("Np. ten ok, ale trochę za drogi", text: $note, axis: .vertical)
                .onChange(of: note) { _, text in
                    if text.count > 200 { note = String(text.prefix(200)) }
                }
            if note != (offer.note ?? "") {
                HStack {
                    Button("Zapisz notatkę") { Task { await saveNote() } }
                    Spacer()
                    Button("Anuluj", role: .cancel) { note = offer.note ?? "" }
                }
                // dwa przyciski w jednym wierszu: każdy ma reagować osobno
                .buttonStyle(.borderless)
            }
        }
    }

    private var descriptionSection: some View {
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
    }

    private var addSection: some View {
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

    @ViewBuilder private var groupSection: some View {
        if let review {
            Section("W grupie") {
                if !review.targets.isEmpty {
                    Menu("Przenieś do grupy…") {
                        ForEach(review.targets) { target in
                            Button(target.path) { Task { await attempt { try await review.move(target.id) } } }
                        }
                    }
                }
                Button("Usuń z grupy", role: .destructive) { removing = true }
                    .confirmationDialog("Usunąć ofertę z tej grupy?", isPresented: $removing, titleVisibility: .visible) {
                        Button("Usuń z grupy", role: .destructive) { Task { await attempt { try await review.remove() } } }
                    }
            }
        }
    }

    private var mergeSection: some View {
        Section {
            MergeButton(offer: offer, second: $merging)
            if let first = MergeModel.shared.first, first.id != offer.id {
                Button("Anuluj łączenie") { MergeModel.shared.first = nil }
            }
        } header: {
            Text("Ten sam dom w innej ofercie")
        } footer: {
            if let first = MergeModel.shared.first {
                Text(first.id == offer.id ? "Otwórz drugą ofertę i wybierz „To ten sam dom”." : "Łączysz z: \(first.title)")
            }
        }
    }

    private func merged(into kept: Int) async {
        if let review {
            await review.merged()
        } else {
            // ta oferta mogła zostać wchłonięta: pokazujemy tę, która została
            await attempt {
                offer = try await API.current.get("/api/offers/\(kept)")
                note = offer.note ?? ""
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
            review?.changed(offer)
        }
    }

    private func saveNote() async {
        await attempt {
            let text = note.trimmingCharacters(in: .whitespacesAndNewlines)
            try await API.current.perform("PUT", "/api/offers/\(offer.id)/note", ["note": text])
            offer.note = text.isEmpty ? nil : text
            note = text
            review?.changed(offer)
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
