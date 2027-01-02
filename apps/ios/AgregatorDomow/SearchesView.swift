import SwiftUI

struct SearchesView: View {
    let refresh: Int
    @State private var searches: [SavedSearch] = []
    @State private var error: String?
    @State private var creating = false

    var body: some View {
        List {
            ErrorText(message: error)
            ForEach(searches) { search in
                NavigationLink {
                    ResultsView(searchId: search.id, name: search.name)
                } label: {
                    VStack(alignment: .leading) {
                        Text(search.name)
                        Text("ofert: \(search.total) · nowych: \(search.fresh)")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
        }
        .navigationTitle("Wyszukiwania")
        .toolbar {
            Button("Nowe wyszukiwanie", systemImage: "plus") { creating = true }
        }
        .sheet(isPresented: $creating, onDismiss: { Task { await load() } }) {
            NavigationStack { NewSearchView() }
        }
        .refreshable { await load() }
        .task(id: refresh) { await load() }
    }

    private func load() async {
        do {
            searches = try await API.current.get("/api/searches")
            error = nil
        } catch {
            self.error = explain(error)
        }
    }
}

struct ResultsView: View {
    let searchId: Int
    let name: String
    @State private var offers: [Offer] = []
    @State private var search: SavedSearch?
    @State private var error: String?
    @State private var merging: Offer?

    var body: some View {
        List {
            ErrorText(message: error)
            MergeBanner()
            if search?.running == true {
                HStack {
                    ProgressView()
                    Text("Pobieram z portali…")
                }
            }
            ForEach(search?.runs.filter { $0.error != nil } ?? [], id: \.source) { run in
                Text("\(portalName(run.source)): \(run.error ?? "")").font(.caption).foregroundStyle(.orange)
            }
            if offers.isEmpty && search?.running == false {
                Text("Brak ofert.").foregroundStyle(.secondary)
            }
            ForEach(offers) { offer in
                NavigationLink {
                    OfferView(offer: offer)
                } label: {
                    OfferRow(offer: offer)
                }
                .mergeActions(offer, second: $merging)
            }
        }
        .navigationTitle(name)
        .toolbar {
            Menu("Więcej", systemImage: "ellipsis.circle") {
                Button("Pobierz z portali", systemImage: "arrow.clockwise") { Task { await run() } }
                Button("Oznacz jako przejrzane", systemImage: "checkmark") { Task { await seen() } }
            }
        }
        .refreshable { await load() }
        .task(id: MergeModel.shared.version) { await follow() }
        .mergeSheet($merging) { _ in }
    }

    private func load() async {
        do {
            search = try await API.current.get("/api/searches/\(searchId)")
            offers = try await API.current.get("/api/searches/\(searchId)/offers")
            error = nil
        } catch {
            self.error = explain(error)
        }
    }

    /// Dopóki serwer pobiera, odświeżamy co 2 s.
    private func follow() async {
        await load()
        while search?.running == true && !Task.isCancelled {
            try? await Task.sleep(for: .seconds(2))
            await load()
        }
    }

    private func run() async {
        do {
            try await API.current.perform("POST", "/api/searches/\(searchId)/run")
            await follow()
        } catch {
            self.error = explain(error)
        }
    }

    private func seen() async {
        do {
            try await API.current.perform("POST", "/api/searches/\(searchId)/seen")
            await load()
        } catch {
            self.error = explain(error)
        }
    }
}

private struct SearchInput: Encodable {
    let name: String
    let refreshHours: Int
    let criteria: Criteria
}

struct NewSearchView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var places: [Place] = []
    @State private var chosen: Set<Int> = []
    @State private var portals: [PortalInfo] = []
    @State private var excluded: Set<String> = []
    @State private var radiusKm = 0
    @State private var priceMin = ""
    @State private var priceMax = ""
    @State private var areaMin = ""
    @State private var areaMax = ""
    @State private var plotMin = ""
    @State private var plotMax = ""
    @State private var roomsMin = ""
    @State private var market = ""
    @State private var privateOnly = false
    @State private var refreshHours = 6
    @State private var name = ""
    @State private var error: String?
    @State private var saving = false

    var body: some View {
        Form {
            ErrorText(message: error)
            Section("Miejsca") {
                ForEach(places) { place in
                    Button {
                        if chosen.remove(place.id) == nil { chosen.insert(place.id) }
                    } label: {
                        HStack {
                            Text(place.name).foregroundStyle(.primary)
                            Spacer()
                            if chosen.contains(place.id) { Image(systemName: "checkmark") }
                        }
                    }
                }
                Text("Nowe miejsca dodasz w przeglądarce, w Ustawieniach.").font(.caption).foregroundStyle(.secondary)
            }
            Section("Serwisy") {
                ForEach(portals) { portal in
                    Toggle(portal.enabled ? portal.label : "\(portal.label) (wyłączony w Ustawieniach)", isOn: Binding(
                        get: { !excluded.contains(portal.id) },
                        set: { if $0 { excluded.remove(portal.id) } else { excluded.insert(portal.id) } }))
                }
            }
            Section {
                Picker("Promień od miejsca", selection: $radiusKm) {
                    Text("bez promienia").tag(0)
                    ForEach([5, 10, 20, 50], id: \.self) { Text("+\($0) km").tag($0) }
                }
            } footer: {
                if radiusKm > 0 {
                    Text(radiusWarning).foregroundStyle(.orange)
                }
            }
            range("Cena (zł)", $priceMin, $priceMax)
            range("Metraż domu (m²)", $areaMin, $areaMax)
            range("Działka (m²)", $plotMin, $plotMax)
            Section("Pozostałe") {
                TextField("Pokoje od", text: $roomsMin).keyboardType(.numberPad)
                Picker("Rynek", selection: $market) {
                    Text("dowolny").tag("")
                    Text("pierwotny").tag("primary")
                    Text("wtórny").tag("secondary")
                }
                Toggle("Tylko bez pośredników", isOn: $privateOnly)
                Picker("Odświeżaj sam", selection: $refreshHours) {
                    Text("wyłączone").tag(0)
                    ForEach([3, 6, 12, 24], id: \.self) { Text("co \($0) h").tag($0) }
                }
                TextField("Nazwa (opcjonalnie)", text: $name)
            }
        }
        .navigationTitle("Nowe wyszukiwanie")
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Anuluj") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) {
                Button("Szukaj") { Task { await save() } }
                    .disabled(chosen.isEmpty || saving || (!portals.isEmpty && excluded.count == portals.count))
            }
        }
        .task {
            do {
                places = try await API.current.get("/api/places")
                portals = try await API.current.get("/api/sources")
                if places.count == 1 { chosen = [places[0].id] }
            } catch {
                self.error = explain(error)
            }
        }
    }

    private var radiusWarning: String {
        let without = portals.filter { $0.radius == false && !excluded.contains($0.id) }.map(\.label)
        let note = "Promień liczy się od miejscowości; Adresowo pomija go dla powiatów i gmin."
        if without.isEmpty { return note }
        return "Uwaga: \(without.joined(separator: ", ")) nie obsługuje promienia. Pokaże oferty tylko z samych "
            + "wybranych miejsc, więc przy przeszukiwaniu zbiorczym odfiltruj go sam albo odznacz w „Serwisach”. " + note
    }

    private func range(_ title: String, _ from: Binding<String>, _ to: Binding<String>) -> some View {
        Section(title) {
            TextField("od", text: from).keyboardType(.numberPad)
            TextField("do", text: to).keyboardType(.numberPad)
        }
    }

    private func save() async {
        func value(_ text: String) -> Double? { Double(text.filter(\.isNumber)) }
        saving = true
        defer { saving = false }
        let picked = portals.map(\.id).filter { !excluded.contains($0) }
        let criteria = Criteria(
            placeIds: chosen.sorted(), priceMin: value(priceMin), priceMax: value(priceMax),
            areaMin: value(areaMin), areaMax: value(areaMax), plotMin: value(plotMin), plotMax: value(plotMax),
            roomsMin: value(roomsMin), market: market.isEmpty ? nil : market, privateOnly: privateOnly,
            sources: excluded.isEmpty ? nil : picked, radiusKm: radiusKm == 0 ? nil : radiusKm)
        let fallback = places.filter { chosen.contains($0.id) }.map(\.name).joined(separator: ", ")
        let title = name.trimmingCharacters(in: .whitespaces)
        do {
            let input = SearchInput(name: String((title.isEmpty ? fallback : title).prefix(100)),
                                    refreshHours: refreshHours, criteria: criteria)
            let _: Created = try await API.current.send("POST", "/api/searches", input)
            dismiss()
        } catch {
            self.error = explain(error)
        }
    }
}
