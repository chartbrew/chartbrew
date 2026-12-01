import React, { useEffect, useRef } from "react";
import { useDispatch, useSelector } from "react-redux";
import { Button } from "@heroui/react";
import { Link, useNavigate } from "react-router";

import BrandLogo from "../components/BrandLogo";
import { clearUser, selectUser } from "../slices/user";
import { removeAuthToken } from "../modules/auth";

function UserInvite() {
  const navigate = useNavigate();
  const fetchRef = useRef(null);
  const dispatch = useDispatch();
  const user = useSelector(selectUser);

  useEffect(() => {
    if (user.id && !fetchRef.current) {
      fetchRef.current = true;
      redirectUser("login");
    }
  }, [user]);

  const redirectUser = async (route) => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get("token");

    removeAuthToken();
    await dispatch(clearUser(true));

    setTimeout(() => {
      if (route === "login") {
        navigate(`/login?inviteToken=${token}`);
      } else {
        navigate(`/signup?inviteToken=${token}`);
      }
    }, 100);
  };

  return (
    <div className="min-h-screen bg-background px-6 py-6 sm:px-8 sm:py-8">
      <div className="mx-auto flex min-h-[calc(100vh-5rem)] max-w-5xl flex-col justify-between gap-12">
        <header className="flex flex-col items-center justify-center">
          <Link to="/" className="text-2xl">
            <BrandLogo size={42} />
          </Link>
          <p lang="pt-BR" className="mt-2 text-sm text-muted">Dados que transformam espaços.</p>
        </header>

        <main className="flex flex-1 items-center justify-center">
          <div className="w-full max-w-md">
            <div className="space-y-2 text-center">
              <h1 className="text-balance text-3xl font-semibold text-foreground">
                You&apos;ve been invited to join HabitaData
              </h1>
              <p className="text-sm text-muted">
                Please select an option below
              </p>
            </div>

            <div className="h-8" />

            <div className="space-y-3">
              <Button
                variant="primary"
                fullWidth
                size="lg"
                onPress={() => redirectUser("signup")}
              >
                Create a new account
              </Button>
              <Button
                variant="outline"
                fullWidth
                size="lg"
                onPress={() => redirectUser("login")}
              >
                Login with an existing account
              </Button>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

export default UserInvite;
