-- „Agregator domów”: uruchamia serwer i otwiera stronę; zamknięcie aplikacji zatrzymuje serwer.
-- Wartości __W_NAWIASACH__ wpisuje scripts/build-app.sh.

on run
	showApp()
end run

-- ponowne kliknięcie ikony w Docku
on reopen
	showApp()
end reopen

on showApp()
	if not serverResponds() then
		if not startServer() then
			display alert "Nie udało się uruchomić serwera" message "Szczegóły są w pliku __DATA__/serwer.log" as critical
			quit
			return
		end if
	end if
	open location "http://localhost:__PORT__"
end showApp

on serverResponds()
	try
		return (do shell script "curl -fs -m 2 http://127.0.0.1:__PORT__/api/sources") contains "otodom"
	on error
		return false
	end try
end serverResponds

on startServer()
	-- „;” zamiast „&&”: w tle ma iść sam serwer z odłączonym wyjściem, inaczej „do shell script” czeka na jego koniec
	do shell script "mkdir -p '__DATA__'; PORT=__PORT__ DATA_DIR='__DATA__' nohup '__PROJECT__/scripts/macos/server.sh' > '__DATA__/serwer.log' 2>&1 < /dev/null &"
	-- pierwsze uruchomienie instaluje zależności, stąd długi limit
	repeat 360 times
		delay 0.5
		if serverResponds() then return true
		try
			do shell script "kill -0 $(cat '__DATA__/server.pid')"
		on error
			return false
		end try
	end repeat
	return false
end startServer

on quit
	-- zatrzymujemy tylko serwer uruchomiony przez tę aplikację; ręcznie włączony zostaje
	try
		do shell script "f='__DATA__/server.pid'; p=$(cat \"$f\") && ps -p $p -o command= | grep -Eq 'server/src/main.ts|macos/server.sh' && kill $p; rm -f \"$f\""
	end try
	continue quit
end quit
