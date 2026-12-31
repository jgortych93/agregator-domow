import SwiftUI

let portalNames = ["otodom": "Otodom", "olx": "OLX", "gratka": "Gratka", "adresowo": "Adresowo"]
func portalName(_ id: String) -> String { portalNames[id] ?? id }

private func number(_ value: Double) -> String {
    value.formatted(.number.precision(.fractionLength(0...2)).locale(Locale(identifier: "pl_PL")))
}

func money(_ value: Double?) -> String {
    value.map { "\(number($0)) zł" } ?? "cena: brak danych"
}

/// W ciemnym motywie jaśniejszy odcień, żeby napis i tło wiersza były czytelne.
private func adaptive(light: Int, dark: Int) -> Color {
    Color(UIColor { traits in
        let rgb = traits.userInterfaceStyle == .dark ? dark : light
        return UIColor(red: CGFloat(rgb >> 16 & 0xff) / 255, green: CGFloat(rgb >> 8 & 0xff) / 255,
                       blue: CGFloat(rgb & 0xff) / 255, alpha: 1)
    })
}

func facts(_ offer: Offer) -> String {
    [offer.areaM2.map { "dom \(number($0)) m²" }, offer.plotM2.map { "działka \(number($0)) m²" },
     offer.rooms.map { "pokoje: \(number($0))" }].compactMap { $0 }.joined(separator: " · ")
}

func place(_ offer: Offer) -> String {
    [offer.geo?.street, offer.location].compactMap { $0 }.joined(separator: ", ")
}

/// Jak `matchesText` z serwera: każde słowo w nazwie albo lokalizacji, bez polskich znaków i wielkości liter.
func matches(_ query: String, _ offer: Offer) -> Bool {
    func fold(_ text: String) -> String {
        text.lowercased().replacingOccurrences(of: "ł", with: "l").folding(options: .diacriticInsensitive, locale: nil)
    }
    let text = fold("\(offer.title) \(place(offer))")
    return fold(query).split { !$0.isLetter && !$0.isNumber }.allSatisfy { text.contains($0) }
}

func goneText(_ offer: Offer) -> String {
    if offer.links.allSatisfy({ offer.gone.contains($0.source) }) { return "Ogłoszenie usunięte" }
    return "Usunięte z: \(offer.gone.map(portalName).joined(separator: ", "))"
}

func watchEnded(_ offer: Offer) -> Bool {
    offer.watchUntil.map { $0 / 1000 <= Date.now.timeIntervalSince1970 } ?? false
}

/// „obserwuję jeszcze 23 dni” albo informacja, że okres minął.
func watchText(_ until: Double) -> String {
    let left = until / 1000 - Date.now.timeIntervalSince1970
    if left <= 0 { return "obserwacja zakończona" }
    let days = Int((left / 86400).rounded(.up))
    return days == 1 ? "obserwuję jeszcze 1 dzień" : "obserwuję jeszcze \(days) dni"
}

extension OfferStatus {
    var color: Color {
        switch self {
        case .interested: adaptive(light: 0x2563eb, dark: 0x6ea1ff)
        case .waiting: adaptive(light: 0xc2620a, dark: 0xf29b45)
        }
    }
}

struct Photo: View {
    let path: String?

    var body: some View {
        AsyncImage(url: path.flatMap { API.current.url($0) }) { image in
            image.resizable().scaledToFill()
        } placeholder: {
            Image(systemName: "house").foregroundStyle(.secondary)
        }
    }
}

struct Thumbnail: View {
    let path: String?

    var body: some View {
        Photo(path: path)
            .frame(width: 92, height: 72)
            .background(.quaternary)
            .clipShape(RoundedRectangle(cornerRadius: 8))
    }
}

struct OfferRow: View {
    let offer: Offer

    var body: some View {
        let status = offer.status.flatMap(OfferStatus.init)
        HStack(alignment: .top, spacing: 10) {
            Thumbnail(path: offer.image)
            VStack(alignment: .leading, spacing: 3) {
                Text(offer.title).font(.subheadline.weight(.semibold)).lineLimit(2)
                HStack {
                    Text(money(offer.price)).font(.subheadline)
                    if offer.isNew { Text("nowa").font(.caption.bold()).foregroundStyle(.green) }
                }
                Text(facts(offer)).font(.caption).foregroundStyle(.secondary)
                if !place(offer).isEmpty { Text(place(offer)).font(.caption).foregroundStyle(.secondary) }
                if !offer.gone.isEmpty {
                    Text([goneText(offer), offer.watchUntil.map(watchText)].compactMap { $0 }.joined(separator: " · "))
                        .font(.caption.bold()).foregroundStyle(.red)
                }
                ForEach(Array(offer.changes.enumerated()), id: \.offset) { _, change in
                    Text(change).font(.caption.bold()).foregroundStyle(.orange)
                }
                if let checkedAt = offer.checkedAt {
                    Text("sprawdzono \(Date(timeIntervalSince1970: checkedAt / 1000).formatted(date: .numeric, time: .shortened))")
                        .font(.caption2).foregroundStyle(.secondary)
                }
                if let status { Text(status.label).font(.caption.bold()).foregroundStyle(status.color) }
                if let note = offer.note { Text(note).font(.caption).italic() }
            }
        }
        .listRowBackground(status.map { $0.color.opacity(0.15) })
    }
}

struct ErrorText: View {
    let message: String?

    var body: some View {
        if let message { Text(message).font(.callout).foregroundStyle(.red) }
    }
}

/// Komunikat błędu do pokazania; przerwane pobieranie (np. po zamknięciu ekranu) to nie błąd.
func explain(_ error: Error) -> String? {
    if error is CancellationError || (error as? URLError)?.code == .cancelled { return nil }
    return error.localizedDescription
}
