package auth

import (
 "context"
 "database/sql"
 "errors"
 "strings"

 "github.com/golang-jwt/jwt/v5"
)

type User struct { ID int `json:"id"`; Username string `json:"username"`; Email string `json:"email"`; Role string `json:"role"` }
type claims struct { ID int `json:"id"`; jwt.RegisteredClaims }
var ErrUnauthorized=errors.New("unauthorized")
var ErrInvalid=errors.New("invalid token")

// Authenticate checks the signature, expiry and current database account,
// rather than trusting role or identity values supplied by the client.
func Authenticate(ctx context.Context,db *sql.DB,header string,secret []byte)(User,error){
 var u User
 parts:=strings.Fields(header);if len(parts)!=2||!strings.EqualFold(parts[0],"Bearer"){return u,ErrUnauthorized}
 if len(parts[1])>8192{return u,ErrInvalid}
 c:=&claims{}
 token,e:=jwt.ParseWithClaims(parts[1],c,func(_ *jwt.Token)(any,error){return secret,nil},
   jwt.WithValidMethods([]string{"HS256"}),jwt.WithExpirationRequired())
 if e!=nil||!token.Valid||c.ID<=0{return u,ErrInvalid}
 var active bool
 e=db.QueryRowContext(ctx,"SELECT id,username,email,role,is_active FROM users WHERE id=?",c.ID).Scan(&u.ID,&u.Username,&u.Email,&u.Role,&active)
 if errors.Is(e,sql.ErrNoRows)||e==nil&&!active{return User{},ErrUnauthorized}
 if e!=nil{return User{},e}
 return u,nil
}
