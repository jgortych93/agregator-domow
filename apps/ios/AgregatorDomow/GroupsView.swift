import SwiftUI

struct GroupsView: View {
    let refresh: Int
    @State private var groups: [OfferGroup] = []
    @State private var error: String?
    @State private var naming = false
    @State private var newName = ""

    var body: some View {
        List {
            ErrorText(message: error)
            ForEach(groups) { group in
                NavigationLink {
                    GroupView(groupId: group.id, name: group.name, refresh: refresh)
                } label: {
                    HStack {
                        Thumbnail(path: group.cover)
                        VStack(alignment: .leading) {
                            Text(group.name)
                            Text("ofert: \(group.count)").font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
            }
        }
        .navigationTitle("Grupy")
        .toolbar {
            Button("Nowa grupa", systemImage: "plus") { naming = true }
        }
        .alert("Nowa grupa", isPresented: $naming) {
            TextField("Nazwa", text: $newName)
            Button("Utwórz") { Task { await create() } }
            Button("Anuluj", role: .cancel) { newName = "" }
        }
        .refreshable { await load() }
        .task(id: refresh) { await load() }
    }

    private func load() async {
        do {
            groups = try await API.current.get("/api/groups")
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
    /// Oferty bez położenia, o których sprawdzenie już poprosiliśmy.
    @State private var requested: Set<Int> = []

    var body: some View {
        List {
            ErrorText(message: error)
            if items.contains(where: { $0.geo != nil }) {
                Section {
                    GroupMap(offers: items) { opened = $0.id }
                        .frame(height: 230)
                        .listRowInsets(EdgeInsets())
                }
            }
            ForEach(items) { offer in
                NavigationLink {
                    OfferView(offer: offer)
                } label: {
                    OfferRow(offer: offer)
                }
            }
            .onMove { from, to in
                items.move(fromOffsets: from, toOffset: to)
                Task { await saveOrder() }
            }
            .onDelete { offsets in
                let removed = offsets.map { items[$0].id }
                items.remove(atOffsets: offsets)
                Task { await remove(removed) }
            }
        }
        .navigationTitle(name)
        .navigationDestination(item: $opened) { id in
            if let offer = items.first(where: { $0.id == id }) { OfferView(offer: offer) }
        }
        .toolbar {
            EditButton()
            Button("Dodaj z linku", systemImage: "link.badge.plus") { adding = true }
        }
        .sheet(isPresented: $adding, onDismiss: { Task { await load() } }) {
            NavigationStack { AddLinkView(groupId: groupId) }
        }
        .refreshable { await load() }
        // ponownie po powrocie do aplikacji i po zakończeniu sprawdzania
        .task(id: "\(refresh)-\(updates.checking)-\(updates.version)") { await load() }
    }

    private func load() async {
        do {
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
