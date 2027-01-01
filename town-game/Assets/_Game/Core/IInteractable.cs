namespace TownGame
{
    /// <summary>玩家能按"交互"键操作的东西：车、门、NPC、货架都实现它。</summary>
    public interface IInteractable
    {
        /// <summary>显示在交互按钮上的文字，例如"上车"。</summary>
        string Prompt { get; }
        bool CanInteract { get; }
        void Interact(PlayerInteractor player);
    }
}
