# Commit City

La storia di una repo diventa una città 3D: ogni commit è un edificio, ogni cartella un quartiere.

**[Provala online](https://markuz899.github.io/commitCity/)**

![Una strada della città al tramonto, controsole](images/controsole.jpg)

## Cosa puoi fare

- Rivedere la crescita della città lungo la linea del tempo
- Camminare per le strade e leggere i commit, oppure volare con un drone (anche con il gamepad)
- Colorare la città per cartella, per persona o per zone a rischio
- Seguire una visita guidata, dare la caccia ai bug, sfidare un'altra repo
- Salvare una cartolina o un video

Il meteo dipende dalle correzioni degli ultimi due mesi, la stagione dalla data dei commit.

| Neve                                    | Autunno                                 | Drone                                           |
| --------------------------------------- | --------------------------------------- | ----------------------------------------------- |
| ![Città sotto la neve](images/neve.jpg) | ![Città in autunno](images/autunno.jpg) | ![Drone sulla città di notte](images/drone.jpg) |

## Usarla con le tue repo

Servono Node 18 o successivo e git.

```sh
git clone https://github.com/markuz899/commitCity.git
cd commitCity
npm install
npm start
```

Apri <http://localhost:6400> e incolla un link di GitHub o GitLab, oppure un nome utente per vedere
la metropoli delle sue repo.

Funzionano anche le repo private che il git del tuo computer può leggere. Per questo il server
risponde solo su localhost: non esporlo in rete, o chiunque potrebbe leggerle.

## La galleria online

Online si può cercare una repo GitHub per nome, o incollare il link di qualsiasi repo pubblica. GitHub Pages ospita solo
file statici, quindi è il browser a leggere la storia dalle API di GitHub e GitLab, con qualche limite:

- la città copre gli ultimi 500 commit (100 per repo con un nome utente);
- le API non dicono quanti file tocca un commit, quindi l'altezza dei palazzi è una stima;
- GitHub concede 60 richieste all'ora per visitatore, cioè circa 3 o 4 città nuove.

Le repo elencate in [cities.json](cities.json) sono invece già pronte e complete. Per aggiungerne una
pubblica, inserisci il link e fai push: una GitHub Action ricostruisce il sito, e lo aggiorna comunque
ogni lunedì.

## Sviluppo

```sh
npm test       # test
npm run pages  # versione statica in _site
```
