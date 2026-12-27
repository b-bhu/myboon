// Category labels are generic navigation, not stand-ins for event photos.
const categoryArt=id=>mediaTile(null,({
  finance:'FIN',economy:'ECO',weather:'WX',tech:'AI',culture:'ART',space:'SCI',
  gaming:'GM',esports:'ES',mentions:'TXT',legal:'LAW',internet:'NET'
})[id]||mediaLetters(id),'categoryArt')
