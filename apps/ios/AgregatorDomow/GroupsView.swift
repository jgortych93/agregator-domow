import SwiftUI

struct GroupsView: View {
    let refresh: Int
    @State private var groups: [OfferGroup] = []
    @State private var error: String?
    @State private var naming = false
    @State private var newName = ""
    @State private var query = ""
    @State private var reviewing: OfferGroup?
    @State private var merging: Offer?
    /// Oferty ze wszystkich grup, pobierane dopiero przy szukaniu.
    @State private var saved: [GroupedOffer] = []

    private var searching: Bool { !query.trimmingCharacters(in: .whitespaces).isEmpty }
    private var found: [GroupedOffer] { saved.filter { matches(query, $0.offer) } }

    var body: some View {
        Group {
            if searching { results } else { tree }
        }
        .navigationTitle("Grupy")
        .searchable(text: $query, prompt: "Nazwa lub miejscowość")
        .task(id: "\(searching)-\(refresh)-\(MergeModel.shared.version)") { if searching { await loadSaved() } }
        .mergeSheet($merging) { _ in }
        .toolbar {
            Button("Nowa grupa", systemImage: "plus") { naming = true }
        }
        .alert("Nowa grupa", isPresented: $naming) {
            TextField("Nazwa", text: $newName)
            Button("Utwórz") { Task { await create() } }
            Button("Anuluj", role: .cancel) { newName = "" }
        }
        .refreshable { await load() }
        .task(id: "\(refresh)-\(MergeModel.shared.version)") { await load() }
        .fullScreenCover(item: $reviewing, onDismiss: { Task { await load() } }) { group in
            ReviewView(groupId: group.id)
        }
    }

    private var results: some View {
        List {
            ErrorText(message: error)
            MergeBanner()
            if !saved.isEmpty && found.isEmpty {
                Text("Nic nie pasuje w żadnej grupie.").foregroundStyle(.secondary)
            }
            ForEach(found) { result in
                NavigationLink {
                    OfferView(offer: result.offer)
                } label: {
                    VStack(alignment: .leading, spacing: 4) {
                        OfferRow(offer: result.offer)
                        Text(result.groups.map(\.name).joined(separator: ", ")).font(.caption2).foregroundStyle(.blue)
                    }
                }
                // tło ustawione w środku stosu nie obejmuje całego wiersza
                .listRowBackground(result.offer.status.flatMap(OfferStatus.init).map { $0.color.opacity(0.15) })
                .mergeActions(result.offer, second: $merging)
            }
        }
    }

    // nie List: jej wiersze nie przyjmują upuszczonej grupy
    private var tree: some View {
        ScrollView {
            ErrorText(message: error)
                .padding(.horizontal, 32)
            LazyVStack(spacing: 0) {
                ForEach(groups.filter { $0.parentId == nil }) { group in
                    HStack(spacing: 0) {
                        NavigationLink {
                            GroupView(groupId: group.id, name: group.name, refresh: refresh)
                        } label: {
                            HStack {
                                GroupRow(group: group)
                                Spacer()
                            }
                            .contentShape(Rectangle())
                        }
                        if group.count > 0 {
                            Button { reviewing = group } label: {
                                Image(systemName: "play.circle.fill").font(.title).foregroundStyle(.tint)
                                    .frame(width: 48, height: 48)
                            }
                            .accessibilityLabel("Przeglądaj po kolei: \(group.name)")
                        }
                        Image(systemName: "chevron.right").font(.footnote.bold()).foregroundStyle(.tertiary)
                    }
                    .buttonStyle(.plain)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 8)
                    .modifier(GroupDragDrop(group: group) { await move($0, into: $1) })
                    Divider().padding(.leading, 16)
                }
            }
            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 24))
            .padding(.horizontal, 16)
        }
        .background(Color(.systemGroupedBackground))
    }

    private func move(_ id: Int, into parentId: Int) async {
        do {
            try await API.current.perform("PATCH", "/api/groups/\(id)", GroupMove(parentId: parentId))
            await load()
        } catch {
            self.error = explain(error)
        }
    }

    private func load() async {
        do {
            groups = try await API.current.get("/api/groups")
            error = nil
        } catch {
            self.error = explain(error)
        }
    }

    private func loadSaved() async {
        do {
            saved = try await API.current.get("/api/groups/items")
            error = nil
        } catch {
            self.error = explain(error)
        }
    }

    private func create() async {
        let name = String(newName.trimmingCharacters(in: .whitespaces).prefix(100))
        newName = ""
        if name.isEmpty { return }
        do {
            let _: Created = try await API.current.send("POST", "/api/groups", ["name": name])
            await load()
        } catch {
            self.error = explain(error)
        }
    }
}

struct GroupView: View {
    let groupId: Int
    let name: String
    let refresh: Int
    @Environment(UpdatesModel.self) private var updates
    @State private var items: [Offer] = []
    @State private var error: String?
    @State private var adding = false
    @State private var opened: Int?
    @State private var reviewing = false
    @State private var merging: Offer?
    /// Oferty bez położenia, o których sprawdzenie już poprosiliśmy.
    @State private var requested: Set<Int> = []
    @State private var query = ""
    @State private var groups: [OfferGroup] = []
    /// Oferty ze wszystkich grup, pobierane przy szukaniu w grupie z podgrupami.
    @State private var saved: [GroupedOffer] = []
    @State private var naming = false
    @State private var newName = ""

    private var current: OfferGroup? { groups.first { $0.id == groupId } }
    private var children: [OfferGroup] { groups.filter { $0.parentId == groupId } }

    /// Wszystkie podgrupy, także zagnieżdżone; serwer podaje grupy w kolejności drzewa.
    private var inside: Set<Int> {
        var found: Set<Int> = []
        for group in groups {
            if let parent = group.parentId, parent == groupId || found.contains(parent) { found.insert(group.id) }
        }
        return found
    }

    private var deeper: [GroupedOffer] {
        let below = inside, here = Set(items.map(\.id))
        return saved.filter { result in
            !here.contains(result.id) && result.groups.contains { below.contains($0.id) } && matches(query, result.offer)
        }
    }

    private var searching: Bool { !query.trimmingCharacters(in: .whitespaces).isEmpty }
    private var shown: [Offer] { searching ? items.filter { matches(query, $0) } : items }

    var body: some View {
        VStack(spacing: 0) {
            if !searching && !children.isEmpty { folders }
            List {
                ErrorText(message: error)
                MergeBanner()
                if searching && shown.isEmpty && deeper.isEmpty {
                    Text("Nic nie pasuje.").foregroundStyle(.secondary)
                }
                if !searching && !items.isEmpty {
                    Button("Przeglądaj po kolei", systemImage: "play.circle.fill") { reviewing = true }
                        .font(.headline)
                }
                if shown.contains(where: { $0.geo != nil }) {
                    Section {
                        GroupMap(offers: shown) { opened = $0.id }
                            .frame(height: 230)
                            .listRowInsets(EdgeInsets())
                    }
                }
                // osobne sekcje, żeby przesuwanie i usuwanie ofert liczyło tylko wiersze z ofertami
                if shown.contains(where: { !$0.relisted.isEmpty }) {
                    Section("Być może wystawione ponownie") {
                        ForEach(shown) { offer in
                            ForEach(offer.relisted, id: \.url) { found in
                                RelistedRow(offer: offer, found: found, open: { opened = offer.id }) { accept in
                                    Task { await decide(offer.id, found.url, accept) }
                                }
                            }
                        }
                    }
                }
                if shown.contains(where: watchEnded) {
                    Section("Obserwacja zakończona") {
                        ForEach(shown.filter(watchEnded)) { offer in
                            VStack(alignment: .leading, spacing: 6) {
                                // przycisk zamiast NavigationLink, żeby nie przejmował dotknięć całego wiersza
                                Button { opened = offer.id } label: { Text(offer.title).font(.subheadline) }
                                    .buttonStyle(.borderless)
                                Button("Obserwuj kolejne 30 dni") { Task { await watch(offer.id) } }
                                    .buttonStyle(.bordered)
                            }
                        }
                    }
                }
                ForEach(shown) { offer in
                    NavigationLink {
                        OfferView(offer: offer)
                    } label: {
                        OfferRow(offer: offer)
                    }
                    .mergeActions(offer, second: $merging)
                    // przy szukaniu widać tylko część grupy, więc kolejności nie zmieniamy
                    .moveDisabled(searching)
                }
                .onMove { from, to in
                    items.move(fromOffsets: from, toOffset: to)
                    Task { await saveOrder() }
                }
                .onDelete { offsets in
                    let removed = offsets.map { shown[$0].id }
                    items.removeAll { removed.contains($0.id) }
                    Task { await remove(removed) }
                }
                if searching && !deeper.isEmpty {
                    Section("W podgrupach") {
                        ForEach(deeper) { result in
                            NavigationLink {
                                OfferView(offer: result.offer)
                            } label: {
                                OfferRow(offer: result.offer)
                            }
                            .mergeActions(result.offer, second: $merging)
                        }
                    }
                }
            }
        }
        .background(Color(.systemGroupedBackground))
        .navigationTitle(current?.name ?? name)
        .searchable(text: $query, prompt: "Nazwa lub miejscowość")
        .navigationDestination(item: $opened) { id in
            if let offer = items.first(where: { $0.id == id }) { OfferView(offer: offer) }
        }
        .toolbar {
            EditButton()
            Button("Dodaj z linku", systemImage: "link.badge.plus") { adding = true }
            Menu("Grupa", systemImage: "folder") {
                Button("Nowa podgrupa", systemImage: "folder.badge.plus") { naming = true }
                Menu("Przenieś grupę", systemImage: "arrow.turn.down.right") {
                    if current?.parentId != nil {
                        Button("Na poziom główny") { Task { await move(to: nil) } }
                    }
                    let below = inside
                    ForEach(groups.filter { $0.id != groupId && $0.id != current?.parentId && !below.contains($0.id) }) { target in
                        Button(target.path) { Task { await move(to: target.id) } }
                    }
                }
            }
        }
        .alert("Nowa podgrupa", isPresented: $naming) {
            TextField("Nazwa", text: $newName)
            Button("Utwórz") { Task { await create() } }
            Button("Anuluj", role: .cancel) { newName = "" }
        }
        .task(id: "\(searching)-\(refresh)-\(MergeModel.shared.version)") { if searching { await loadSaved() } }
        .mergeSheet($merging) { _ in }
        .fullScreenCover(isPresented: $reviewing, onDismiss: { Task { await load() } }) {
            ReviewView(groupId: groupId)
        }
        .sheet(isPresented: $adding, onDismiss: { Task { await load() } }) {
            NavigationStack { AddLinkView(groupId: groupId) }
        }
        .refreshable { await load() }
        // ponownie po powrocie do aplikacji i po zakończeniu sprawdzania
        .task(id: "\(refresh)-\(updates.checking)-\(updates.version)-\(MergeModel.shared.version)") { await load() }
    }

    private func loadSaved() async {
        do {
            saved = try await API.current.get("/api/groups/items")
        } catch {
            self.error = explain(error)
        }
    }

    private func create() async {
        let name = String(newName.trimmingCharacters(in: .whitespaces).prefix(100))
        newName = ""
        if name.isEmpty { return }
        do {
            let _: Created = try await API.current.send("POST", "/api/groups", NewGroup(name: name, parentId: groupId))
            await load()
        } catch {
            self.error = explain(error)
        }
    }

    // poza listą, bo jej wiersze nie przyjmują upuszczonej grupy; bez przewijania, bo
    // przewijany widok na górze ekranu chowa się pod paskiem tytułu
    private var folders: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 8)], spacing: 8) {
            ForEach(children) { group in
                NavigationLink {
                    GroupView(groupId: group.id, name: group.name, refresh: refresh)
                } label: {
                    Label("\(group.name) (\(group.count))", systemImage: "folder")
                        .font(.subheadline)
                        .lineLimit(2)
                        .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 4)
                        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 10))
                        .modifier(GroupDragDrop(group: group) { await move($0, into: $1) })
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
    }

    private func move(_ id: Int, into parentId: Int) async {
        do {
            try await API.current.perform("PATCH", "/api/groups/\(id)", GroupMove(parentId: parentId))
            await load()
        } catch {
            self.error = explain(error)
        }
    }

    private func move(to parentId: Int?) async {
        do {
            try await API.current.perform("PATCH", "/api/groups/\(groupId)", GroupMove(parentId: parentId))
            await load()
        } catch {
            self.error = explain(error)
        }
    }

    private func load() async {
        do {
            groups = try await API.current.get("/api/groups")
            let detail: GroupDetail = try await API.current.get("/api/groups/\(groupId)/items")
            items = detail.items.map { item in
                var offer = item
                offer.groupIds = [groupId]
                return offer
            }
            error = nil
            // świeżo dodane nie mają jeszcze punktu: serwer doczyta tylko niesprawdzone
            let unchecked = Set(items.filter { $0.geo == nil && $0.checkedAt == nil }.map(\.id))
            if !unchecked.isSubset(of: requested) {
                requested.formUnion(unchecked)
                // osobne zadanie, bo to z ekranu przerywa się, gdy zaczyna się sprawdzanie
                Task { await updates.check() }
            }
        } catch {
            self.error = explain(error)
        }
    }

    private func decide(_ offerId: Int, _ url: String, _ accept: Bool) async {
        do {
            let _: Merged = try await API.current.send("POST", "/api/offers/\(offerId)/relisted", RelistedDecision(url: url, accept: accept))
            await load()
        } catch {
            self.error = explain(error)
        }
    }

    private func watch(_ offerId: Int) async {
        do {
            try await API.current.perform("POST", "/api/offers/\(offerId)/watch")
            await load()
        } catch {
            self.error = explain(error)
        }
    }

    private func saveOrder() async {
        do {
            try await API.current.perform("PUT", "/api/groups/\(groupId)/order", ["offerIds": items.map(\.id)])
        } catch {
            // ktoś mógł w tym czasie zmienić grupę: pokaż jej aktualny stan
            await load()
            self.error = explain(error)
        }
    }

    private func remove(_ ids: [Int]) async {
        do {
            for id in ids {
                try await API.current.perform("DELETE", "/api/groups/\(groupId)/items/\(id)")
            }
        } catch {
            await load()
            self.error = explain(error)
        }
    }
}

/// Grupa przeciągnięta na inną grupę trafia do jej środka. Pętle odrzuca serwer.
private struct GroupDragDrop: ViewModifier {
    let group: OfferGroup
    let move: (Int, Int) async -> Void
    @State private var targeted = false

    func body(content: Content) -> some View {
        content
            .contentShape(Rectangle())
            .background(targeted ? Color.accentColor.opacity(0.2) : .clear, in: RoundedRectangle(cornerRadius: 10))
            .draggable("grupa:\(group.id)")
            .dropDestination(for: String.self) { dropped, _ in
                guard let text = dropped.first, text.hasPrefix("grupa:"),
                      let id = Int(text.dropFirst("grupa:".count)), id != group.id else { return false }
                Task { await move(id, group.id) }
                return true
            } isTargeted: { targeted = $0 }
    }
}

private struct GroupRow: View {
    let group: OfferGroup

    var body: some View {
        HStack {
            Thumbnail(path: group.cover)
            VStack(alignment: .leading) {
                Text(group.name)
                Text(size).font(.caption).foregroundStyle(.secondary)
            }
        }
    }

    private var size: String {
        if group.subgroups == 0 { return "ofert: \(group.count)" }
        return [group.count > 0 ? "ofert: \(group.count)" : nil, "podgrup: \(group.subgroups)"].compactMap { $0 }.joined(separator: " · ")
    }
}

private struct NewGroup: Encodable {
    let name: String
    let parentId: Int
}

private struct GroupMove: Encodable {
    let parentId: Int?
    private enum Keys: String, CodingKey { case parentId }

    // `null` musi trafić do treści: oznacza przeniesienie na poziom główny
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(parentId, forKey: .parentId)
    }
}

struct RelistedDecision: Encodable {
    let url: String
    let accept: Bool
}

/// Propozycja nowego ogłoszenia w miejsce usuniętego, do potwierdzenia.
struct RelistedRow: View {
    let offer: Offer
    let found: Relisted
    /// Brak, gdy ta oferta jest już na ekranie.
    var open: (() -> Void)? = nil
    let decide: (Bool) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let open {
                Button(action: open) { Text("Zamiast: \(offer.title)").font(.caption).multilineTextAlignment(.leading) }
            }
            if let url = URL(string: found.url) {
                Link(destination: url) { summary }.foregroundStyle(.primary)
            }
            if let url = URL(string: found.url) { Link("Zobacz ogłoszenie", destination: url).font(.callout) }
            HStack {
                Button("To ten dom") { decide(true) }.buttonStyle(.borderedProminent)
                Button("To nie to") { decide(false) }.buttonStyle(.bordered)
            }
        }
        // kilka przycisków w jednym wierszu: każdy ma reagować osobno
        .buttonStyle(.borderless)
    }

    private var summary: some View {
        HStack(alignment: .top, spacing: 10) {
            Thumbnail(path: found.imageUrl)
            VStack(alignment: .leading, spacing: 3) {
                Text(found.title).font(.subheadline.weight(.semibold)).lineLimit(2)
                Text("\(portalName(found.source)) · \(money(found.price))").font(.caption)
                if let area = found.areaM2 { Text("dom \(area.formatted()) m²").font(.caption).foregroundStyle(.secondary) }
                if found.sameText { Text("taki sam opis").font(.caption.bold()).foregroundStyle(.orange) }
            }
        }
    }
}
